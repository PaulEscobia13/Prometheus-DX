import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { VentureTimeInChoice } from './VentureTimeInChoice';
const ventures = [
  { id: 'park', name: 'Parkey' },
  { id: 'prom', name: 'Prometheus' },
];
describe('quick venture Time In', () => {
  it('starts with one venture click without project or confirmation controls', () => {
    const onStart = vi.fn();
    render(
      <VentureTimeInChoice
        ventures={ventures}
        rates={[]}
        starting={false}
        onStart={onStart}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Parkey Time in →' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith('park', null, null);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
  it('automatically uses a single applicable rate', () => {
    const onStart = vi.fn();
    render(
      <VentureTimeInChoice
        ventures={ventures}
        rates={[
          {
            id: 'r',
            ventureId: 'park',
            roleName: 'Engineer',
            hourlyRate: '1200',
          },
        ]}
        starting={false}
        onStart={onStart}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Parkey Time in →' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith('park', null, 'r');
  });
  it('asks for an explicit role only when there are multiple rates', () => {
    const onStart = vi.fn();
    render(
      <VentureTimeInChoice
        ventures={ventures}
        rates={[
          { id: 'r1', ventureId: 'park', roleName: 'CTO', hourlyRate: '1200' },
          {
            id: 'r2',
            ventureId: 'park',
            roleName: 'DevOps',
            hourlyRate: '1080',
          },
        ]}
        starting={false}
        onStart={onStart}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Parkey Time in →' }));
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'DevOps 1,080 credits/hour' }),
    );
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith('park', null, 'r2');
  });
  it('disables venture choices during a start request and shows errors for retry', () => {
    render(
      <VentureTimeInChoice
        ventures={ventures}
        rates={[]}
        starting
        error="Could not start"
        onStart={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Parkey Time in →' }),
    ).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not start');
  });
});
