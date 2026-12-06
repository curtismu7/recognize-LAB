import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import RunObservabilityPanel from '../src/RunObservabilityPanel.jsx';

const empty = { source: 'mock', rows: [], coverage: { person: 'not-logged', agent: 'not-logged', authorize: 'not-logged', privilege: 'not-logged', gateway: 'not-logged', resource: 'not-logged' }, reasons: {}, window: { from: '2026-12-04T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' } };
const response = (body) => ({ ok: true, json: async () => body });
const row = { id: 'row-1', at: '2026-12-04T00:00:00.000Z', layer: 'gateway', product: 'lab mock', outcome: 'allowed', message: 'The lab permitted this call.', origin: 'simulated' };

describe('lab run observability boundary', () => {
  it('shows the no-run state without fetching or inventing a record', async () => {
    const request = vi.spyOn(globalThis, 'fetch');
    render(<RunObservabilityPanel source="mock" />);
    expect(screen.getByTestId('ro-empty')).toHaveTextContent('Run the demo');
    expect(request).not.toHaveBeenCalled();
  });
  it('loads only the current run, names its Mock evidence and clears on Reset', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ record: empty }) });
    const { rerender } = render(<RunObservabilityPanel runId="run-one" source="mock" />);
    expect(await screen.findByTestId('ro-basis')).toHaveTextContent('Simulated');
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledWith('/api/run-observability?runId=run-one&kind=mock', expect.anything());
    rerender(<RunObservabilityPanel runId="" source="mock" resetKey={1} />);
    expect(screen.getByTestId('ro-empty')).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    rerender(<RunObservabilityPanel runId="run-two" source="real" resetKey={2} />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });
  it('shows collection errors and never renders a record under the wrong source', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 0, json: async () => ({ error: 'unreachable', message: 'The lab server is unreachable. Check that it is running, then retry.' }) });
    const { rerender } = render(<RunObservabilityPanel runId="failed-run" source="mock" />);
    expect(await screen.findByTestId('ro-error')).toHaveTextContent('server is unreachable');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ record: empty }) });
    rerender(<RunObservabilityPanel runId="next-run" source="real" />);
    expect(await screen.findByTestId('ro-mismatch')).toHaveTextContent('collected in mock mode but the page is in real mode');
  });
  it('discards an old response after a mode switch or new run', async () => {
    let finish;
    vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockReturnValueOnce(new Promise(() => {}));
    const { rerender } = render(<RunObservabilityPanel runId="slow-run" source="mock" />);
    rerender(<RunObservabilityPanel runId="new-run" source="real" />);
    finish({ ok: true, status: 200, json: async () => ({ record: empty }) });
    await waitFor(() => expect(screen.queryByTestId('ro-error')).not.toBeInTheDocument());
    expect(screen.getByTestId('ro-empty')).toBeInTheDocument();
  });
  it('keys redacted records by app-owned correlation and counts their rows in the shared summary', async () => {
    const record = { ...empty, runId: '<id>', correlation: { runId: 'original-one' }, rows: [row] };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ record }));
    render(<RunObservabilityPanel runId="original-one" source="mock" />);
    expect(await screen.findByTestId('ro-summary')).toHaveTextContent('1 allowed, 0 refused');
    expect(screen.getByTestId('ro-summary')).not.toHaveTextContent('No log lines');
    expect(screen.queryByTestId('ro-error')).not.toBeInTheDocument();
    expect(record.runId).toBe('<id>');
  });

  it('honestly identifies a successful lookup with no matching run', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ record: null, message: 'No matching run in this mode and workspace yet.' }));
    render(<RunObservabilityPanel runId="missing" source="mock" />);
    expect(await screen.findByTestId('ro-error')).toHaveTextContent('No matching run in this mode and workspace yet.');
  });

  it('keeps Real response rows distinct from product log rows in the supplied evidence', async () => {
    const record = { ...empty, source: 'real', rows: [{ id: 'row-1', at: '2026-12-04T00:00:00.000Z', layer: 'resource', product: 'door response', outcome: 'info', message: 'The door call did not yield a completed verdict.', origin: 'response', detail: { completed: false } }], coverage: { ...empty.coverage, resource: 'response' } };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ record }) });
    render(<RunObservabilityPanel runId="incomplete-run" source="real" />);
    expect(await screen.findByText('The door call did not yield a completed verdict.')).toBeInTheDocument();
    expect(screen.getByTestId('ro-summary')).toHaveTextContent('1 for information');
    expect(screen.getByTestId('ro-summary')).toHaveTextContent('0 refused');
    expect(screen.queryByText(/logged.*token endpoint/)).not.toBeInTheDocument();
    expect(screen.getByText('Where these logs live and where they stream')).toBeInTheDocument();
  });
});