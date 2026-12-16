// TEMP dev harness (not committed): writes contract SQL for the lab. APM_PRINT=<json [{name, input}]> APM_OUT=<file>
import * as fs from 'fs';
import * as inv from '../contracts/inventory';
import * as ovr from '../contracts/serviceOverview';
import * as smap from '../contracts/serviceMap';
const mods: Record<string, any> = { ...inv, ...ovr, ...smap };
it('prints', () => {
  const spec = process.env.APM_PRINT;
  if (!spec) { return; }
  const mins = Number(process.env.APM_MINS || 15);
  const to = new Date(); const from = new Date(to.getTime() - mins * 60000);
  const f = (d: Date) => `toDateTime64('${d.toISOString().replace('T', ' ').replace('Z', '')}', 3, 'UTC')`;
  const out = (JSON.parse(spec) as Array<{ name: string; input: any }>).map(({ name, input }) => {
    const q = mods[name](input);
    return `-- ${q.id} ${q.source}\n` + q.sql.split('$__fromTime').join(f(from)).split('$__toTime').join(f(to)) + '\nFORMAT JSONEachRow;\n';
  });
  fs.writeFileSync(process.env.APM_OUT!, out.join('\n'));
});
