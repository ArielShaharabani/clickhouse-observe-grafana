/**
 * How the Databases pages show a statement. A thin seam over the span view's shared `DbStatement`
 * (SQL pretty-print and highlighting): until that component is merged this is a plain monospace
 * block, and switching is this file's body only.
 */
import React from 'react';
import { css, cx } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { useStyles2 } from '@grafana/ui';

interface Props {
  statement: string;
  /** Database system (`postgresql`, `redis`...), for the formatter. */
  system?: string;
  /** One line, cut with an ellipsis (table cells). */
  compact?: boolean;
}

export function DbStatementView({ statement, compact }: Props) {
  const styles = useStyles2(getStyles);
  const text = compact ? statement.replace(/\s+/g, ' ').trim() : statement.trim();
  return (
    <code className={cx(styles.code, compact ? styles.compact : styles.full)} title={compact ? text : undefined}>
      {text}
    </code>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  code: css`
    font-family: ${theme.typography.fontFamilyMonospace};
    font-size: ${theme.typography.bodySmall.fontSize};
    color: ${theme.colors.text.primary};
  `,
  compact: css`
    display: block;
    max-width: 640px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  full: css`
    display: block;
    padding: ${theme.spacing(1.5)};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 360px;
    overflow: auto;
  `,
});
