"use client";

import * as React from "react";

function matches(query: string) {
  return {
    subscribe(onStoreChange: () => void) {
      if (typeof window === "undefined") return () => {};

      const mediaQuery = window.matchMedia(query);
      mediaQuery.addEventListener("change", onStoreChange);

      return () => mediaQuery.removeEventListener("change", onStoreChange);
    },
    getSnapshot() {
      return typeof window !== "undefined" && window.matchMedia(query).matches;
    },
  };
}

function getServerSnapshot() {
  return false;
}

// Phones and tablets, held either way: the sidebar becomes a drawer.
// Keep in step with the "docked" variant and the tablet table rules in globals.css.
const mobile = matches("(width < 64rem), (pointer: coarse) and (width <= 85.375rem)");
// Below tablet width, wide registers switch to record cards.
const phone = matches("(width < 40rem)");

export function useIsMobile() {
  return React.useSyncExternalStore(mobile.subscribe, mobile.getSnapshot, getServerSnapshot);
}

export function useIsPhone() {
  return React.useSyncExternalStore(phone.subscribe, phone.getSnapshot, getServerSnapshot);
}
