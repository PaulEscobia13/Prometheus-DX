import { describe, it, expect } from 'vitest';
import { toNotification } from '../notifications/notifications.service';
import {
  notificationPath,
  presentNotification,
} from '../../shared/notification-presentation';

describe('financial review notifications', () => {
  it('preserves the venture context from the database through the financial destination', () => {
    const ventureId = '11111111-1111-4111-8111-111111111111';
    const notification = toNotification({
      id: '22222222-2222-4222-8222-222222222222',
      type: 'FINANCIAL_REVIEW',
      data: { ventureId, message: 'Philip submitted a receipt for Parkey.' },
      actorMember: null,
      project: null,
      outcome: null,
      createdAt: new Date(),
      readAt: null,
    });
    expect(presentNotification(notification)).toMatchObject({
      title: 'Cash contribution review',
      description: 'Philip submitted a receipt for Parkey.',
      category: 'Review',
    });
    expect(notificationPath(notification)).toBe(
      `/financials?venture=${ventureId}`,
    );
  });
});
