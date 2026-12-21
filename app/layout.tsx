import type { ReactNode } from "react";
import "./home.css";

export const metadata = {
  title: "CareerLift | CV and cover-letter coach",
  description: "A writing coach for Indian fresh graduates preparing their first job applications.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
