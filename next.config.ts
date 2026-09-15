import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ExcelJS is used only by Node.js route handlers for workbook import/export.
  // Keep it external to the Next.js/Turbopack server bundle so Vercel loads
  // the installed package directly from node_modules.
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
