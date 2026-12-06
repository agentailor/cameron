import { SecurityPanels, type SessionView } from "@/components/settings/SecurityPanels";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { readSignInConfig } from "@/lib/auth/config";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { ownerTimezone } from "@/lib/config/timezone";
import * as securityLog from "@/lib/repositories/securityEventRepository";
import * as sessionRepo from "@/lib/repositories/sessionRepository";
import { deviceLabel } from "@/lib/security/deviceLabel";
import { SECURITY_LOG_PAGE } from "@/lib/security/logPage";
import { toLogRow } from "@/lib/security/eventWords";

export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  const owner = await requireOwnerPage();
  const now = new Date();
  const [{ timezone }, page, active] = await Promise.all([
    ownerTimezone(),
    securityLog.list({ limit: SECURITY_LOG_PAGE }),
    owner.email
      ? sessionRepo.listActive(readSignInConfig(process.env)?.owners ?? [owner.email], now)
      : Promise.resolve([]),
  ]);

  const sessions: SessionView[] = active.map((s) => ({
    id: s.id,
    email: s.ownerEmail,
    device: deviceLabel(s.userAgent),
    ip: s.ip,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    current: s.id === owner.sessionId,
  }));

  return (
    <SettingsSection
      id="security"
      summary={
        owner.email
          ? `Signed in as ${owner.email}. Who can be an owner is set on the server, not here.`
          : "Sign-in isn't configured, so Cameron is open to this machine only. Set it up on the server to require it."
      }
    >
      <SecurityPanels
        sessions={sessions}
        canManage={Boolean(owner.email)}
        now={now.toISOString()}
        timezone={timezone}
        initialRows={page.rows.map(toLogRow)}
        initialCursor={page.nextCursor}
      />
    </SettingsSection>
  );
}
