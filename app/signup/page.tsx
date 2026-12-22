import SignupForm from "@/app/signup/SignupForm";
import { safeNextPath } from "@/lib/org";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <SignupForm next={safeNextPath(next)} />;
}
