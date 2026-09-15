"use client";

import { useState } from "react";
import PortfolioSheet from "@/components/PortfolioSheet";
import SoldSharesSheet from "@/components/SoldSharesSheet";
import {
  WorkbookNavigationProvider,
  type WorkbookSheet,
} from "@/components/WorkbookNavigation";

export default function PortfolioWorkbook() {
  const [sheet, setSheet] = useState<WorkbookSheet>("us");

  return (
    <WorkbookNavigationProvider currentSheet={sheet} openSheet={setSheet}>
      <main className="h-dvh overflow-hidden">
        {sheet === "sold" ? <SoldSharesSheet /> : <PortfolioSheet />}
      </main>
    </WorkbookNavigationProvider>
  );
}
