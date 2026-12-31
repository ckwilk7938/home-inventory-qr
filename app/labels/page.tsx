import type { Metadata } from "next";
import { LabelsPage } from "./labels-page";

export const metadata: Metadata = {
  title: "Print QR Labels | Home Inventory QR",
};

export default function Page() {
  return <LabelsPage />;
}
