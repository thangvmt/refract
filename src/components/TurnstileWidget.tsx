"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "dark" | "light" | "auto";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => string;
      remove?: (widgetId: string) => void;
      reset?: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  visible: boolean;
  onToken: (token: string) => void;
  onExpire: () => void;
  resetNonce?: number;
}

const TURNSTILE_SCRIPT_ID = "cf-turnstile-api-script";

export function TurnstileWidget({
  visible,
  onToken,
  onExpire,
  resetNonce = 0,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  const mountWidgetRef = useRef<(() => void) | null>(null);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";

  useEffect(() => {
    onTokenRef.current = onToken;
    onExpireRef.current = onExpire;
  }, [onToken, onExpire]);

  const isLocalhost = useSyncExternalStore(
    () => () => {},
    () => {
      const host = window.location.hostname;
      return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    },
    () => false
  );

  useEffect(() => {
    if (!visible || !siteKey || isLocalhost) return;
    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current && window.turnstile.remove) {
        window.turnstile.remove(widgetIdRef.current);
      }
      containerRef.current.innerHTML = "";
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: "dark",
        callback: (token: string) => {
          if (!cancelled) onTokenRef.current(token);
        },
        "expired-callback": () => {
          if (!cancelled) onExpireRef.current();
        },
        "error-callback": () => {
          if (!cancelled) onExpireRef.current();
        },
      });
    };
    mountWidgetRef.current = mountWidget;

    if (window.turnstile) {
      mountWidget();
    } else {
      let script = document.getElementById(
        TURNSTILE_SCRIPT_ID
      ) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", mountWidget);
        if (widgetIdRef.current && window.turnstile?.remove) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      mountWidgetRef.current = null;
      if (widgetIdRef.current && window.turnstile?.remove) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [visible, siteKey, isLocalhost]);

  useEffect(() => {
    if (resetNonce <= 0 || !visible || !siteKey || isLocalhost) return;
    onExpireRef.current();
    if (!window.turnstile) return;
    if (widgetIdRef.current && typeof window.turnstile.reset === "function") {
      try {
        window.turnstile.reset(widgetIdRef.current);
        return;
      } catch {
        // Fall through to full remove + re-render
      }
    }
    if (widgetIdRef.current && window.turnstile.remove) {
      try {
        window.turnstile.remove(widgetIdRef.current);
      } catch {
        // Ignore cleanup error before re-mount
      }
      widgetIdRef.current = null;
    }
    mountWidgetRef.current?.();
  }, [resetNonce, visible, siteKey, isLocalhost]);

  if (!visible || isLocalhost) return null;

  if (!siteKey) {
    return (
      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
        Public Live Verification requires Cloudflare Turnstile (currently Snapshot / Judge Reserve / BYOK only).
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[#23252c] bg-[#09090b] p-2.5">
      <div ref={containerRef} />
    </div>
  );
}
