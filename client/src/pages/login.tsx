import { useState } from "react";
import { Loader2, LockKeyhole, UserRound } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";

export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login({ username, password });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign in failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070b13] text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-6 py-10">
        <div className="grid w-full max-w-5xl gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="rounded-2xl border border-slate-800 bg-[radial-gradient(circle_at_top_left,_rgba(59,130,246,0.14),_transparent_35%),linear-gradient(180deg,_rgba(15,23,42,0.96),_rgba(2,6,23,0.98))] p-8 shadow-2xl shadow-black/30">
            <div className="mb-8 flex items-center gap-3">
              <div className="rounded-xl border border-sky-900/60 bg-sky-950/50 p-2 text-sky-300">
                <LockKeyhole className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.24em] text-slate-500">TradeBot AI</div>
                <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Secure Operator Access</h1>
              </div>
            </div>
            <div className="space-y-4 font-mono text-sm text-slate-400">
              <p>
                Sign in to access your isolated trading workspace, Alpaca configuration, analytics,
                and model runtime controls.
              </p>
              <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-500">
                <div>Session model: server-side token, 7-day sliding expiry</div>
                <div>Credential model: per-user Alpaca key/secret stored server-side only</div>
                <div>Access model: admin-created accounts, no public registration</div>
              </div>
            </div>
          </div>

          <Card className="border-slate-800 bg-slate-950/90 shadow-2xl shadow-black/30">
            <CardHeader className="space-y-2 border-b border-slate-800 pb-5">
              <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-slate-500">
                Login
              </div>
              <CardTitle className="text-xl text-slate-100">Username and Password</CardTitle>
            </CardHeader>
            <CardContent className="pt-6">
              <form className="space-y-5" onSubmit={handleSubmit}>
                <div className="space-y-2">
                  <Label className="text-xs uppercase tracking-[0.18em] text-slate-500" htmlFor="username">
                    Username
                  </Label>
                  <div className="relative">
                    <UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
                    <Input
                      id="username"
                      autoComplete="username"
                      className="border-slate-800 bg-slate-900 pl-9 text-slate-100"
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs uppercase tracking-[0.18em] text-slate-500" htmlFor="password">
                    Password
                  </Label>
                  <div className="relative">
                    <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
                    <Input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      className="border-slate-800 bg-slate-900 pl-9 text-slate-100"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </div>
                </div>

                {error ? (
                  <div className="rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-300">
                    {error}
                  </div>
                ) : null}

                <Button
                  type="submit"
                  className="w-full bg-sky-600 text-white hover:bg-sky-500"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Sign In
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

