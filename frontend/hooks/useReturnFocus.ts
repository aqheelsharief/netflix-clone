"use client";
import { useEffect } from "react";

/*
| Remembers what had focus when a dialog mounted and gives focus back when it unmounts (doc 5, 7.4).
| The dialogs here are mounted only while open, so mount = open and unmount = close.
*/
export function useReturnFocus() {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      // Wait a tick so the dialog's own focus handling has finished before we move focus.
      setTimeout(() => {
        if (opener && opener !== document.body && document.contains(opener)) opener.focus();
      }, 0);
    };
  }, []);
}
