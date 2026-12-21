import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, Space_Grotesk, Syne } from "next/font/google";
import { Providers } from "@/components/Providers";
import { DEFAULT_STUDIO_THEME, THEME_STORAGE_KEY } from "@/lib/theme";
import "./globals.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
  axes: ["opsz", "SOFT", "WONK"],
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const syne = Syne({
  subsets: ["latin"],
  variable: "--font-syne",
  display: "swap",
  weight: ["600", "700"],
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "HERMES mail — Find, draft, deliver",
  applicationName: "Hermes mail",
  description:
    "A human-in-the-loop lead studio. Search a niche, enrich prospects, draft outreach, and send — on your terms.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Hermes mail",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icons/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0B0C0E",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Prevent theme flash before React hydrates. Light only on /app (studio). */
const themeBootScript = `
(function(){
  try {
    var path=location.pathname||"";
    var onApp=path==="/app"||path.indexOf("/app/")===0;
    var k=${JSON.stringify(THEME_STORAGE_KEY)};
    var t=localStorage.getItem(k);
    if(onApp) {
      document.documentElement.setAttribute(
        "data-theme",
        (t==="light"||t==="dark")?t:${JSON.stringify(DEFAULT_STUDIO_THEME)}
      );
    } else {
      document.documentElement.setAttribute("data-theme","dark");
    }
  } catch(e) {
    document.documentElement.setAttribute("data-theme","dark");
  }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${fraunces.variable} ${spaceGrotesk.variable} ${syne.variable} ${inter.variable}`}
    >
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
