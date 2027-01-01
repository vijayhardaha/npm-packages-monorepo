declare module 'react' {
  export namespace JSX {
    interface Element {
      readonly kind: 'jsx';
    }

    interface IntrinsicElements {
      [element: string]: Record<string, unknown>;
    }
  }
}

declare module 'react/jsx-runtime' {
  export namespace JSX {
    interface Element {
      readonly kind: 'jsx';
    }

    interface IntrinsicElements {
      [element: string]: Record<string, unknown>;
    }
  }

  export function jsx(type: unknown, props: unknown, key?: string): JSX.Element;
  export function jsxs(type: unknown, props: unknown, key?: string): JSX.Element;
}
