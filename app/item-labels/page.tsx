import type { Metadata } from "next";
import { ItemLabelsPage } from "./item-labels-page";

export const metadata: Metadata = {
  title: "Small Area QR Labels | Home Inventory QR",
};

export default function Page() {
  return <ItemLabelsPage />;
}
