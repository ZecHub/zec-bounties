"use client";

import React, { useEffect, useState } from "react";
import { FaDiscord, FaGithub } from "react-icons/fa";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useBounty } from "@/lib/bounty-context";
import { useRouter, useSearchParams } from "next/navigation";
import { backendUrl } from "@/lib/configENV";
import {
  startGithubLogin,
  startDiscordLogin,
  getGithubOAuthErrorMessage,
} from "@/lib/githubLogin";

export function LoginForm({ mode = "page" }: { mode?: "page" | "modal" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUsed, setLastUsed] = useState<string | null>(null);
  const { login, currentUser } = useBounty();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Surface OAuth callback errors that arrive as ?error=...
  useEffect(() => {
    const msg = getGithubOAuthErrorMessage(searchParams.get("error"));
    if (msg) setOauthError(msg);
  }, [searchParams]);

  useEffect(() => {
    setLastUsed(window.localStorage.getItem("lastAuthProvider"));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setOauthError(null);
    setIsLoading(true);

    try {
      const result = await login(email, password);

      if (result.success && result.user) {
        window.localStorage.setItem("lastAuthProvider", "password");
        // Check user role and redirect accordingly
        if (result.user.role === "ADMIN") {
          router.push("/admin");
        } else {
          router.push("/home");
        }
      } else {
        setError("Invalid email or password");
      }
    } catch (err) {
      console.error("Login error:", err);
      setError("Login failed. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const isModal = mode === "modal";

  const content = (
    <Card className={isModal ? "w-full border-0 shadow-none" : "w-full max-w-md"}>
      <CardHeader className={isModal ? "space-y-1 px-0 pt-0 text-center" : "space-y-1 text-center"}>
          <div className="flex items-center justify-center mb-4">
            <img
              src="/ZecHubBlue.png"
              alt="ZecHub"
              style={{ height: "5rem" }}
            />
          </div>
          <CardTitle className="text-2xl font-bold">ZEC Bounties</CardTitle>
          <CardDescription>
            {isModal
              ? "Sign in to continue."
              : "Log in to start earning bounties."}
          </CardDescription>
      </CardHeader>
      <CardContent className={isModal ? "px-0 pb-0" : "space-y-5"}>
          {(error || oauthError) && (
            <Alert className="border-destructive/30 bg-destructive/10">
              <AlertDescription className="text-destructive">
                {error || oauthError}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-3">
            {!isModal && (
              <p className="text-center text-sm font-medium text-muted-foreground">
                Continue with an account
              </p>
            )}

            <a
              href={`${backendUrl}/auth/github`}
              data-skip-external-guard="true"
              className="block"
              onClick={(e) => {
                e.preventDefault();
                startGithubLogin();
              }}
            >
              <Button
                type="button"
                variant="outline"
                className="relative h-12 w-full justify-center gap-3 border-border bg-background font-medium hover:bg-muted"
                disabled={isLoading}
              >
                <FaGithub className="h-5 w-5" />
                <span>Continue with GitHub</span>
                {lastUsed === "github" && (
                  <Badge className="absolute right-3 bg-primary/10 text-primary hover:bg-primary/10">
                    Last used
                  </Badge>
                )}
              </Button>
            </a>

            <a
              href={`${backendUrl}/auth/discord`}
              data-skip-external-guard="true"
              className="block"
              onClick={(e) => {
                e.preventDefault();
                startDiscordLogin();
              }}
            >
              <Button
                type="button"
                variant="outline"
                className="relative h-12 w-full justify-center gap-3 border-border bg-background font-medium hover:bg-muted"
                disabled={isLoading}
              >
                <FaDiscord className="h-5 w-5 text-[#5865F2]" />
                <span>Continue with Discord</span>
                {lastUsed === "discord" && (
                  <Badge className="absolute right-3 bg-primary/10 text-primary hover:bg-primary/10">
                    Last used
                  </Badge>
                )}
              </Button>
            </a>
          </div>

          {(!isModal || process.env.NODE_ENV === "development") && (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              <span>or</span>
              <div className="h-px flex-1 bg-border" />
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {process.env.NODE_ENV === "development" && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="Enter your email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="bg-muted/50 border"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="bg-muted/50 border"
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full h-11 font-medium"
                  disabled={isLoading}
                >
                  {isLoading ? "Signing in..." : "Sign In"}
                </Button>
              </>
            )}

          </form>
          {!isModal && process.env.NODE_ENV !== "development" && (
            <p className="text-center text-xs text-muted-foreground">
              Use GitHub or Discord to securely sign in.
            </p>
          )}
      </CardContent>
    </Card>
  );

  if (isModal) return content;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background text-foreground px-4">
      {content}
    </div>
  );
}
