/** Account, plan and sign-in pages sit in the centred content column. */
export default function ContentLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-[1240px] px-4 py-12 md:px-6">{children}</main>;
}
