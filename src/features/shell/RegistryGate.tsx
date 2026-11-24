import { useAuth } from '../auth/auth-context';
import { RegistryPage } from '../registry/RegistryPage';

export function RegistryGate() {
  const { member, session } = useAuth();
  if (member?.workspaceRole === 'ADMINISTRATOR') {
    return <RegistryPage accessToken={session?.access_token} membersOnly />;
  }

  return (
    <section className="placeholder-page">
      <h1>Registry access required</h1>
      <p>Only workspace administrators can manage workspace members.</p>
    </section>
  );
}
