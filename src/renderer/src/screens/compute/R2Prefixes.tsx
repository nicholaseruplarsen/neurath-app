import { Mono } from '@/components/ui'
import { r2VolumesRefresh, useR2Volumes } from '@/data/skypilot'
import { Head } from '@/screens/SkyPilot'

const fmtBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`)

export function R2Prefixes() {
  const { value, error, reload } = useR2Volumes()
  const ok = value?.state === 'ok' ? value : null
  const total = ok ? ok.prefixes.reduce((s, p) => s + p.bytes, 0) : 0
  const listing = !error && (!value || value.state === 'waiting')
  return (
    <>
      <Head title="R2 prefixes">
        <span className="sky-spacer" />
        {ok && <span className="muted small">{`${fmtBytes(total)} of the 10 GB free tier · listed ${new Date(ok.at).toLocaleTimeString()}`}</span>}
        <button type="button" className="btn btn-ghost btn-sm" disabled={listing} title={listing ? 'Listing is running' : 'List every bucket again'} onClick={() => void r2VolumesRefresh().then(reload)}>
          Refresh
        </button>
      </Head>
      <p className="sky-note">Read-only: every R2 bucket, summed by its top-level prefix. Jobs reach these through the compute tool&apos;s scoped short-lived tokens.</p>
      {error && (
        <p className="sky-error" role="alert">
          {/unknown|no such|not a (backend )?method/i.test(error) ? 'This needs a Neurath release: the running backend has no r2.volumes yet.' : error}
        </p>
      )}
      {value?.state === 'error' && (
        <p className="sky-error" role="alert">
          {value.reason}
        </p>
      )}
      {listing && <p className="sky-note">Listing R2 buckets…</p>}
      {ok && ok.truncated.length > 0 && <p className="sky-note">{`Too many objects to list in full: ${ok.truncated.join(', ')}; their totals are partial.`}</p>}
      {ok && (
        <table className="sky-table">
          <thead>
            <tr>
              <th>Bucket</th>
              <th>Prefix</th>
              <th className="n">Size</th>
              <th className="n">Objects</th>
              <th>Last modified</th>
            </tr>
          </thead>
          <tbody>
            {ok.prefixes.map((p) => (
              <tr key={`${p.bucket}/${p.prefix}`} data-volume={`${p.bucket}/${p.prefix}`}>
                <td className="sky-name">{p.bucket}</td>
                <td>
                  <Mono>{p.prefix || '(top level)'}</Mono>
                </td>
                <td className="n">{fmtBytes(p.bytes)}</td>
                <td className="n">{p.objects.toLocaleString()}</td>
                <td className="muted">{p.lastModified ? new Date(p.lastModified).toLocaleString() : 'empty'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
