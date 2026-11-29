import { IBM_Plex_Mono, IBM_Plex_Sans, Montserrat } from "next/font/google";

// Design system "Type": Montserrat headings, IBM Plex Sans UI, IBM Plex Mono identifiers.
// All three cover Lithuanian (latin-ext).
export const montserrat = Montserrat({
  subsets: ["latin", "latin-ext"],
  weight: ["600", "700"],
  variable: "--font-montserrat",
  display: "swap",
});

export const plexSans = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
});

export const plexMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["500"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const fontVariables = `${montserrat.variable} ${plexSans.variable} ${plexMono.variable}`;
