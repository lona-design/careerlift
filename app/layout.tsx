import type { ReactNode } from "react";
import "./typography.css";
import "./home.css";

const title = "CareerLift | CV and cover-letter coach";
const description =
  "A writing coach for Indian fresh graduates preparing their first job applications.";

export const metadata = {
  title,
  description,
  openGraph: { title, description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
