import { useCallback, useEffect, useRef, useState } from 'react'
import { isCaptchaStale, loadLoginCaptcha } from '@/services/auth/loginCaptcha'
import type { CaptchaAnswer, LoginCaptcha } from '@/types/auth'

export interface LoginCaptchaState {
  /** Null while no picture is asked, or while the server has not said yet. */
  captcha: LoginCaptcha | null
  typed: string
  setTyped: (typed: string) => void
  loading: boolean
  /** The server answers, but the picture did not come. */
  failed: boolean
  renew: () => void
  /** For a page left open longer than the picture lives; no timer asks the server for anything. */
  renewIfStale: () => void
  answer: () => CaptchaAnswer | undefined
}

/** Asks once the server answers, so a tablet that is offline shows neither a picture nor an error about one. */
export function useLoginCaptcha(serverUrl: string, reachable: boolean): LoginCaptchaState {
  const [captcha, setCaptcha] = useState<LoginCaptcha | null>(null)
  const [typed, setTyped] = useState('')
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const shownAt = useRef(0)
  // The number of the newest question: an answer to an older one must not replace its picture.
  const latest = useRef(0)
  const askedFor = useRef<string | null>(null)

  const renew = useCallback(() => {
    const mine = ++latest.current
    setTyped('')
    setLoading(true)
    loadLoginCaptcha().then(
      next => {
        if (mine !== latest.current) return
        shownAt.current = performance.now()
        setCaptcha(next)
        setFailed(false)
        setLoading(false)
      },
      () => {
        if (mine !== latest.current) return
        setCaptcha(null)
        setFailed(true)
        setLoading(false)
      }
    )
  }, [])

  // Once for a server; after that only a failed sign-in or the button asks for another picture.
  useEffect(() => {
    if (!reachable || askedFor.current === serverUrl) return
    askedFor.current = serverUrl
    renew()
  }, [serverUrl, reachable, renew])

  const renewIfStale = useCallback(() => {
    if (captcha && !loading && isCaptchaStale(captcha, shownAt.current, performance.now())) renew()
  }, [captcha, loading, renew])

  return {
    captcha,
    typed,
    setTyped,
    loading,
    failed: failed && reachable,
    renew,
    renewIfStale,
    answer: () => (captcha?.captchaId ? { captchaId: captcha.captchaId, captchaAnswer: typed.trim() } : undefined)
  }
}
