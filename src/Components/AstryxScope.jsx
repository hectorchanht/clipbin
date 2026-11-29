import React from 'react';

/**
 * The one Astryx scope wrapper for Clipbin (fleet optimization wave,
 * step 5). Wrap ONLY control subtrees — a form's fields/buttons, a
 * control row — never whole pages: the Dawn theme's reset layer
 * restyles h1–h6/p/small/code/hr inside a scope. Mode + brand mapping
 * live in src/theme/astryx-scope.css.
 *
 * `style` passes through so flex rows can keep their exact layout
 * (e.g. style={{ display: 'contents' }} makes the wrapper layout-free
 * while tokens still inherit into the controls).
 *
 * @param {{ children: React.ReactNode, className?: string, style?: React.CSSProperties }} props
 */
export default function AstryxScope({ children, className = undefined, style = undefined }) {
  return (
    <div
      data-astryx-theme="dawn"
      className={className ? `astryx-scope ${className}` : 'astryx-scope'}
      style={style}
    >
      {children}
    </div>
  );
}
