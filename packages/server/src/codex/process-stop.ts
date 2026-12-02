import { execFile } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

async function waitForExit(isAlive: () => boolean, deadline: number): Promise<void> {
  if (!isAlive() || performance.now() >= deadline) return
  await wait(25)
  return waitForExit(isAlive, deadline)
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (
      (error && typeof error === 'object' && 'code' in error ? error.code : undefined) === 'ESRCH'
    )
      return false
    throw error
  }
}

async function windowsTree(pid: number): Promise<number[]> {
  // Snapshot descendants before EOF lets the launcher exit and lose its tree.
  const script = `$all = @(Get-CimInstance Win32_Process); $owned = [System.Collections.Generic.HashSet[int]]::new(); [void]$owned.Add(${pid}); do { $added = $false; foreach ($entry in $all) { if ($owned.Contains([int]$entry.ParentProcessId) -and $owned.Add([int]$entry.ProcessId)) { $added = $true } } } while ($added); @($owned) | ConvertTo-Json -Compress`
  const { stdout } = await execute(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 5_000 },
  )
  const parsed: unknown = JSON.parse(stdout)
  const ids = Array.isArray(parsed) ? parsed : [parsed]
  if (!ids.every((id) => Number.isInteger(id) && id > 1))
    throw new Error('Invalid Codex process tree')
  return ids
}

/** Stops only an owned Windows tree or POSIX process group. */
export async function stopProcessTree(
  child: ChildProcessWithoutNullStreams,
  graceMs = 2_000,
  forceMs = 1_000,
) {
  const pid = child.pid
  if (!pid) return
  const windows = process.platform === 'win32'
  let pids = [pid]
  if (windows && child.exitCode === null && child.signalCode === null) {
    try {
      pids = await windowsTree(pid)
    } catch (error) {
      try {
        await execute('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          timeout: 5_000,
        })
      } catch {
        if (alive(pid)) throw error
      }
      if (alive(pid)) throw error
      return
    }
  }
  const groupAlive = () => (windows ? pids.some(alive) : alive(-pid))
  if (!groupAlive()) return
  child.stdin.end()
  const deadline = performance.now() + graceMs
  await waitForExit(groupAlive, deadline)
  if (!groupAlive()) return
  if (windows) {
    const running = pids.filter(alive)
    if (running.length) {
      try {
        await execute(
          'taskkill.exe',
          [...running.flatMap((id) => ['/PID', String(id)]), '/T', '/F'],
          { windowsHide: true, timeout: 5_000 },
        )
      } catch (error) {
        if (groupAlive()) throw error
      }
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch (error) {
      if (groupAlive()) throw error
    }
  }
  const forcedDeadline = performance.now() + forceMs
  await waitForExit(groupAlive, forcedDeadline)
  if (groupAlive()) throw new Error('Codex process tree stop timed out')
}
