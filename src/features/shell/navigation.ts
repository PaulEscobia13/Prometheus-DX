import type { WorkspaceRole } from '../../../shared/contracts/member';

export interface NavigationItem {
  label: string;
  path: string;
  icon:
    | 'home'
    | 'projects'
    | 'visiwork'
    | 'schedule'
    | 'team'
    | 'reports'
    | 'wallet'
    | 'notifications'
    | 'registry';
}

const navigation: NavigationItem[] = [
  { label: 'Home', path: '/workspace', icon: 'home' },
  { label: 'Projects', path: '/projects', icon: 'projects' },
  { label: 'VisiWork', path: '/visiwork', icon: 'visiwork' },
  { label: 'Schedule', path: '/schedule', icon: 'schedule' },
  { label: 'Team', path: '/team', icon: 'team' },
  { label: 'Reports & Analytics', path: '/reports', icon: 'reports' },
  { label: 'Ventures', path: '/ventures', icon: 'registry' },
  { label: 'Financials', path: '/financials', icon: 'wallet' },
];

export function navigationForRole(role: WorkspaceRole): NavigationItem[] {
  void role;
  return navigation;
}

export const utilityNavigation: NavigationItem[] = [
  { label: 'Notifications', path: '/notifications', icon: 'notifications' },
];

export function breadcrumbsForPath(pathname: string): string[] {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length < 2) return [];
  return segments.map((segment) =>
    segment.replace(/-/g, ' ').replace(/^./, (value) => value.toUpperCase()),
  );
}
