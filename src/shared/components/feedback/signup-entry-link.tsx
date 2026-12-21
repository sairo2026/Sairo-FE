"use client";

import Link from "next/link";
import { useLaunchAvailability } from "./launch-availability";

export function SignupEntryLink({
  className,
  label = "회원가입",
}: {
  className?: string;
  label?: string;
}) {
  const availability = useLaunchAvailability();
  const signupOpen =
    availability.isSuccess && availability.fetchStatus === "idle" && availability.data.memberSignup;

  return (
    <Link href="/signup" className={className}>
      {signupOpen ? label : "가입 안내"}
    </Link>
  );
}
