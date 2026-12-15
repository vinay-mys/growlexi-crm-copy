import { desc } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import { getServerPrincipal } from "@/server/auth/session";
import { usersRepo } from "@/server/repositories/core.repo";
import { requireRole } from "@/server/auth/rbac";
import { db } from "@/server/db/client";
import { apiKeys } from "@/server/db/schema";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CrmSettingsForm, NewApiKeyDialog, NewUserDialog, RevokeApiKeyButton } from "@/components/forms/admin-dialogs";
import { IntegrationSettingsCard } from "@/components/integration-settings-card";
import { anthropicSettingsView, meerkatsApiSettingsView } from "@/server/services/event-definitions.service";
import { crmSettings } from "@/server/services/crm-settings.service";
import { env } from "@/config";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const principal = await getServerPrincipal();
  requireRole(principal, ["manager", "admin"]);
  const [t, format] = await Promise.all([getTranslations("admin"), getFormatter()]);
  const isAdmin = principal.kind === "user" && principal.user.role === "admin";
  const [users, integration, keys, settings] = await Promise.all([
    usersRepo.list(),
    Promise.all([meerkatsApiSettingsView(), anthropicSettingsView()]).then(([m, anthropic]) => ({ ...m, anthropic })),
    isAdmin ? db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt)) : Promise.resolve([]),
    crmSettings(),
  ]);
  const base = env().APP_URL.replace(/\/$/, "");

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
        {isAdmin && <NewUserDialog />}
      </div>

      {isAdmin && <IntegrationSettingsCard view={integration} />}

      {isAdmin && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4 pb-2">
            <div>
              <CardTitle>{t("apiKeys.title")}</CardTitle>
              <CardDescription>{t("apiKeys.desc")}</CardDescription>
            </div>
            <NewApiKeyDialog />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg bg-surface-sunken p-3 font-mono text-caption text-ink-body">
              <p>POST {base}/api/v1/external/meetings</p>
              <p>POST {base}/api/v1/external/meetings/batch</p>
              <p>GET&nbsp; {base}/api/v1/external/meetings/upcoming?withinMinutes=60</p>
              <p>POST {base}/api/v1/external/meetings/:id/reminded</p>
              <p>GET&nbsp; {base}/api/v1/external/meetings/:id/context</p>
              <p>GET&nbsp; {base}/api/v1/external/records/:type/:id/context</p>
              <p>POST {base}/api/v1/external/tasks · /external/activities</p>
              <p>POST {base}/api/v1/external/outbound/campaigns · /replies · /leads</p>
              <p className="mt-1 text-ink-muted">Authorization: Bearer crm_live_…</p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("apiKeys.name")}</TableHead>
                  <TableHead>{t("apiKeys.scopes")}</TableHead>
                  <TableHead>{t("apiKeys.lastUsed")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.map((k) => (
                  <TableRow key={k.id} className={k.revokedAt ? "opacity-50" : undefined}>
                    <TableCell className="font-medium">{k.name}</TableCell>
                    <TableCell>{k.scopes.join(", ")}</TableCell>
                    <TableCell className="text-ink-muted">
                      {k.revokedAt ? t("apiKeys.revoked") : k.lastUsedAt ? format.relativeTime(k.lastUsedAt) : t("apiKeys.never")}
                    </TableCell>
                    <TableCell className="text-right">{!k.revokedAt && <RevokeApiKeyButton id={k.id} />}</TableCell>
                  </TableRow>
                ))}
                {keys.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-ink-muted">{t("apiKeys.none")}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{t("crmSettings.title")}</CardTitle>
          <CardDescription>{t("crmSettings.desc")}</CardDescription>
        </CardHeader>
        <CardContent>{isAdmin ? <CrmSettingsForm initial={settings} /> : <p className="text-body-sm text-ink-muted">{t("adminOnly")}</p>}</CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{t("users")}</CardTitle>
          <CardDescription>{t("usersDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("email")}</TableHead>
                <TableHead>{t("role")}</TableHead>
                <TableHead>{t("active")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{u.role}</Badge>
                  </TableCell>
                  <TableCell>{u.active ? "✓" : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
