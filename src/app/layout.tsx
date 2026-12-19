import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { homeFor, navUser } from "@/server/auth";
import NavBar from "./ui/NavBar";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "DhakaDrive-VQA",
  description: "Annotation platform for the DhakaDrive-VQA benchmark",
  robots: { index: false, follow: false },
};

const ANNOTATOR_NAV = [
  { href: "/", label: "Home" },
  { href: "/write", label: "Write" },
  { href: "/questions", label: "My questions" },
  { href: "/check", label: "Check" },
  { href: "/progress", label: "My progress" },
  { href: "/standings", label: "Standings" },
];

// A baseliner only answers questions for the human baseline.
const BASELINER_NAV = [{ href: "/baseline", label: "Answer" }];

// A grounder in the live sprint only checks, so has nothing to write.
const GROUNDER_NAV = ANNOTATOR_NAV.filter((item) => item.href !== "/write" && item.href !== "/questions");

const ADMIN_NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/sprints", label: "Sprints" },
  { href: "/admin/questions", label: "Questions" },
  { href: "/admin/benchmark", label: "Benchmark" },
  { href: "/admin/baseline", label: "Baseline" },
  { href: "/admin/export", label: "Export" },
  // Open to everyone; only the admin can switch on real names there.
  { href: "/standings", label: "Standings" },
  // Annotators, videos, models, taxonomy and the admin account, as tabs.
  { href: "/admin/settings", label: "Settings" },
];

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Who's signed in and whether they only check, in one statement.
  const user = await navUser();
  const nav = !user
    ? []
    : user.role === "admin" ? ADMIN_NAV : user.role === "baseliner" ? BASELINER_NAV : user.grounder ? GROUNDER_NAV : ANNOTATOR_NAV;

  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        {user && (
          <NavBar
            nav={nav}
            homeHref={homeFor(user.role)}
            displayName={user.display_name}
            accountHref={user.role === "admin" ? "/admin/account" : undefined}
          />
        )}
        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
