import { ProtectedRoute } from "@/workspace/components/auth/protected-route";
import { Navbar } from "@/workspace/components/layout/navbar";

export default function TeamLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <ProtectedRoute requireTeam>{children}</ProtectedRoute>;
}
