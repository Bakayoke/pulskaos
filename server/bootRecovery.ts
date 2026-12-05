/**
 * Deploy handover fix.
 *
 * On a deploy the new server boots and loads the saved snapshot while the old
 * server is still running; the old one only writes its final state when it gets
 * SIGTERM, after the new one has already loaded. Rooms created — or players who
 * joined — in that window are missing on the new server, so their rejoin fails
 * with "not found" and the client drops the session.
 *
 * For a few minutes after boot, a failed join/rejoin re-reads the snapshot and
 * pulls in the missing room, or just the missing player, before trying again.
 */
type PlayerLike = { id: string; connected: boolean }
type RoomLike = { code: string; players: PlayerLike[]; sessionTokens?: Record<string, string> }

const BOOT_WINDOW_MS = 3 * 60_000
const bootedAt = Date.now()

export function createBootRecovery<R extends RoomLike>(opts: {
  load: () => Promise<{ rooms?: R[] } | null | undefined>
  getRoom: (code: string) => R | null | undefined
  hydrate: (rooms: R[]) => void
}) {
  return async function recoverFromSnapshot(code: unknown, playerId?: unknown): Promise<boolean> {
    if (Date.now() - bootedAt > BOOT_WINDOW_MS) return false
    const c = String(code ?? '').toUpperCase().trim()
    if (!c) return false

    let stored: R | undefined
    try {
      stored = (await opts.load())?.rooms?.find((r) => r.code === c)
    } catch {
      return false
    }
    if (!stored) return false

    const live = opts.getRoom(c)
    if (!live) {
      opts.hydrate([stored])
      return Boolean(opts.getRoom(c))
    }

    if (playerId == null) return false
    const pid = String(playerId)
    if (live.players.some((p) => p.id === pid)) return false
    const sp = stored.players.find((p) => p.id === pid)
    if (!sp) return false

    const restored = { ...sp, connected: false } as typeof sp & { socketId?: string | null }
    if ('socketId' in restored) restored.socketId = null
    live.players.push(restored)
    const token = stored.sessionTokens?.[pid]
    if (token) live.sessionTokens = { ...(live.sessionTokens ?? {}), [pid]: token }
    return true
  }
}
