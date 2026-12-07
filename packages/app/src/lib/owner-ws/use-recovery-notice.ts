import { useEffect, useState } from 'react'

/** One grace period per interruption, independent of individual retry attempts. */
export function useRecoveryNotice(recovering: boolean, failed: boolean): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    setElapsed(false)
    if (!recovering) return undefined
    const timer = setTimeout(() => setElapsed(true), 3000)
    return () => clearTimeout(timer)
  }, [recovering])
  return failed || (recovering && elapsed)
}
