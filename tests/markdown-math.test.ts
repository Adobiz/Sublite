import { describe, expect, it } from 'vitest';
import { renderFormulaToMathML, renderMathBatch } from '../src/services/math-render';
import { protectMath } from '../src/shared/markdown-math';

describe('AI reply math', () => {
  it('preserves timestamps and bold markup around inline math', () => {
    const { markdown, tokens } = protectMath(
      String.raw`[01:20] **$x^2$** 和 \(\frac{1}{2}\)`,
      renderFormulaToMathML,
    );
    expect(markdown).toContain('[01:20] **');
    expect(tokens[0].html).toContain('<msup>');
    expect(tokens[1].html).toContain('<mfrac>');
  });
  it('keeps multiline display equations intact', () => {
    const { tokens } = protectMath(
      String.raw`$$
\begin{aligned}
a &= b \\
c &= d
\end{aligned}
$$ 和 \[\sqrt{x}\]`,
      renderFormulaToMathML,
    );
    expect(tokens).toHaveLength(2);
    expect(tokens[0].html).toContain('<mtable');
    expect(tokens[1].html).toContain('display="block"');
  });
  it('leaves code and prices alone', () => {
    expect(protectMath('`$x$` $10 和 $20', renderFormulaToMathML).tokens).toHaveLength(0);
    expect(protectMath('```js\n$x$\n```', renderFormulaToMathML).tokens[0].code).toBe(true);
    expect(protectMath('```math\nx^2\n```', renderFormulaToMathML).tokens[0].html).toContain('<msup>');
  });
  it('keeps invalid and partial equations readable', () => {
    expect(protectMath('$$a\n**b', renderFormulaToMathML).tokens[0].source).toBe('$$a\n**b');
    expect(protectMath('$\\badcommand$', renderFormulaToMathML).tokens[0].html).toBeUndefined();
  });
  it('does not turn model-supplied HTML into active elements', () => {
    expect(protectMath('$\\text{<script>}$', renderFormulaToMathML).tokens[0].html).not.toContain('<script>');
  });
  it('extracts tex tokens without KaTeX and renders batches in background service', () => {
    const { tokens } = protectMath(String.raw`公式 $a^2+b^2=c^2$`);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].tex).toBe('a^2+b^2=c^2');
    expect(tokens[0].html).toBeUndefined();
    const batch = renderMathBatch([{ source: tokens[0].source, tex: tokens[0].tex!, display: false }]);
    expect(batch[tokens[0].source]).toContain('<msup>');
  });
});
