import { useEffect, useState } from 'react';
import { get } from './api.js';
import RunObservability from './run-observability/RunObservability.jsx';

export const RUN_OBS_STREAMS = [
  { product: 'recognize-LAB server (stands in for the gateway)', lives: 'the lab server’s stdout: one timestamped line per decision (policy, face check, approval check, tool), never a token or a password', streams: 'nothing in this local build; a container log collector could ship stdout to a SIEM' },
  { product: 'PingOne Recognize and PingOne sign-in (Real)', lives: 'in PingOne’s own logs; this lab does not read them. Real rows here are the answers the lab received', streams: 'PingOne’s own audit and log streaming, set up in the tenant' },
];

export default function RunObservabilityPanel({ runId, source = 'mock', resetKey = 0 }) {
  const [record, setRecord] = useState(null);
  useEffect(() => {
    let current = true;
    setRecord(null);
    if (runId) get(`/api/run-observability?runId=${encodeURIComponent(runId)}&kind=${source}`).then((response) => {
      if (!current) return;
      if (response.ok) setRecord(response.data.record || { error: 'no_matching_run', message: response.data.message || 'No matching run was found.' });
      else { setRecord({ error: response.data.error || 'unreachable', message: response.data.message }); console.error('run-observability failed', response.status, response.data.error || 'unreachable'); }
    });
    return () => { current = false; };
  }, [runId, source, resetKey]);
  // The shared panel resets itself by the redacted display id; use the app-owned run id only for that React key.
  return <RunObservability key={record?.correlation?.runId || runId || 'empty'} record={record} source={source} streams={RUN_OBS_STREAMS} />;
}
