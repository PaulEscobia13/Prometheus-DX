import { describe, expect, it } from 'vitest';
import {
  breadcrumbsForPath,
  navigationForRole,
  utilityNavigation,
} from './navigation';

describe('shell navigation', () => {
  it('keeps Registry out of the sidebar utilities', () => {
    expect(utilityNavigation.map((item) => item.label)).toEqual([
      'Notifications',
    ]);
  });

  it('keeps the signed-in Home dashboard separate from the public landing route', () => {
    expect(
      navigationForRole('MEMBER').find((item) => item.label === 'Home')?.path,
    ).toBe('/workspace');
  });

  it('keeps VisiWork and Reports & Analytics as separate primary destinations', () => {
    const navigation = navigationForRole('MEMBER');

    expect(navigation.find((item) => item.label === 'VisiWork')).toMatchObject({
      path: '/visiwork',
    });
    expect(
      navigation.find((item) => item.label === 'Reports & Analytics'),
    ).toMatchObject({ path: '/reports' });
  });

  it('places Ventures in primary navigation', () => {
    expect(navigationForRole('ADMINISTRATOR')).toContainEqual(
      expect.objectContaining({ label: 'Ventures', path: '/ventures' }),
    );
    expect(navigationForRole('MEMBER')).toContainEqual(
      expect.objectContaining({ label: 'Ventures', path: '/ventures' }),
    );
  });

  it('only creates breadcrumbs for deeper routes', () => {
    expect(breadcrumbsForPath('/projects')).toEqual([]);
    expect(breadcrumbsForPath('/projects/example-project')).toEqual([
      'Projects',
      'Example project',
    ]);
  });
});
