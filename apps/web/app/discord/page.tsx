import { redirect } from "next/navigation";

// Discord moved into Settings in 0.40; keep old links working.
export default function DiscordPage() {
  redirect("/settings?open=discord");
}
