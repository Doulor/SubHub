import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./format";

export function useRemote<T>(loader: () => Promise<T>, dependencies: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loaderRef = useRef(loader);
  const requestRef = useRef(0);
  loaderRef.current = loader;

  const reload = useCallback(async (quiet = false) => {
    const requestId = ++requestRef.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const value = await loaderRef.current();
      // 慢响应不能覆盖用户后来选择的页面、时间段或预览格式。
      if (requestId !== requestRef.current) return null;
      setData(value);
      return value;
    } catch (reason) {
      if (requestId === requestRef.current) setError(errorMessage(reason));
      return null;
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => { requestRef.current += 1; };
    // 调用方通过显式依赖控制刷新，loader 每次渲染都会更新到 ref。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, ...dependencies]);

  return { data, setData, loading, error, reload };
}

export function useDebouncedValue<T>(value: T, delay = 200): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
