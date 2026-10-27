import { createContext, useContext } from "react";
import type { ToastTone } from "../components/ui/Feedback";

export type PageKey = "overview" | "sources" | "nodes" | "groups" | "clients" | "traffic";

export interface AppContextValue {
  navigate: (page: PageKey) => void;
  notify: (tone: ToastTone, title: string, detail?: string) => void;
  refreshKey: number;
  refreshAll: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp 必须在 AppContext 内使用");
  return value;
}
