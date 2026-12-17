import { buildFieldIndex, resolveField } from '../../sql/fields';
import { DESTINATION } from '../sql/dependency';
import { DESTINATION_FIELD_NAME, withVirtualFields } from '../virtualFields';

const config = { columns: { body: 'Body' } } as never;

describe('virtual APM search fields', () => {
  it('adds the destination field once', () => {
    const once = withVirtualFields([]);
    expect(once.map((f) => f.name)).toEqual([DESTINATION_FIELD_NAME]);
    expect(withVirtualFields(once)).toBe(once);
  });
  it('resolves the destination field name to the exit-span destination expression', () => {
    const index = buildFieldIndex(withVirtualFields([]));
    expect(resolveField(DESTINATION_FIELD_NAME, config, index)?.sqlExpr).toBe(DESTINATION);
  });
});
