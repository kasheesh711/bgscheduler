import { useEffect, useState } from "react";

/** `initial` (epoch ms from the server) makes the first render the same on the server and in the browser. */
export function useMinute(initial?: number) {
  const [minute, setMinute] = useState(() => Math.floor((initial || Date.now()) / 60000));
  useEffect(() => {
    let timer: number;
    function schedule() {
      timer = window.setTimeout(() => {
        setMinute(Math.floor(Date.now() / 60000));
        schedule();
      }, 60000 - (Date.now() % 60000));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, []);
  return minute;
}
