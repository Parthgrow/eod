import LoginForm from "@/app/login/LoginForm";
import { safeNextPath } from "@/lib/org";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <LoginForm next={safeNextPath(next)} />;
}
