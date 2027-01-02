// src/hooks/useDebounce.js
import { useState, useEffect } from 'react';

/**
 * Debounces a rapidly changing value (e.g. search input) to prevent laggy re-filtering.
 * @template T
 * @param {T} value
 * @param {number} [delayMs=250]
 * @returns {T}
 */
export function useDebounce(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
