"use client";

import { createContext, useContext, type ReactNode } from "react";

export type WorkbookSheet = "us" | "india" | "sold";

export type PortfolioMarket = "US" | "INDIA";

type WorkbookNavigationValue = {
  currentSheet: WorkbookSheet;
  openSheet: (sheet: WorkbookSheet) => void;
};

const WorkbookNavigationContext = createContext<WorkbookNavigationValue | null>(
  null
);

export function WorkbookNavigationProvider({
  children,
  currentSheet,
  openSheet,
}: {
  children: ReactNode;
  currentSheet: WorkbookSheet;
  openSheet: (sheet: WorkbookSheet) => void;
}) {
  return (
    <WorkbookNavigationContext.Provider value={{ currentSheet, openSheet }}>
      {children}
    </WorkbookNavigationContext.Provider>
  );
}

export function useWorkbookNavigation(): WorkbookNavigationValue {
  const value = useContext(WorkbookNavigationContext);
  if (!value) {
    throw new Error(
      "useWorkbookNavigation must be used inside WorkbookNavigationProvider"
    );
  }
  return value;
}
