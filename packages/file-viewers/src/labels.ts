// SPDX-License-Identifier: MPL-2.0

/**
 * The words the viewers show. The package has no i18n library: the host passes the labels of its language (the
 * `fileviewers` namespace of locales/, same keys as below) and the English defaults fill what is missing. A test keeps
 * the defaults and locales/en/fileviewers.json equal.
 */
export interface ViewerLabels {
  loading: string;
  readFailed: string;
  saveAs: string;
  zoom: {
    out: string;
    in: string;
    box: string;
    auto: string;
    fitWidth: string;
    fitPage: string;
    actual: string;
  };
  image: {
    info: string;
    broken: string;
    showSource: string;
    showImage: string;
  };
  text: {
    wrap: string;
    wrapTitle: string;
  };
  markdown: {
    formatted: string;
    formattedTitle: string;
    source: string;
    sourceTitle: string;
    wide: string;
    wideTitle: string;
  };
  pdf: {
    previous: string;
    next: string;
    page: string;
    of: string;
    loading: string;
    broken: string;
    notConfigured: string;
    pageLabel: string;
    password: string;
    passwordNeeded: string;
    passwordOpen: string;
    passwordWrong: string;
  };
  unsupported: {
    tooLarge: string;
    document: string;
    media: string;
    font: string;
    archive: string;
    binary: string;
    unknown: string;
  };
  external: {
    framed: string;
    blocked: string;
    pdfBlocked: string;
    frameTitle: string;
  };
}

export const DEFAULT_LABELS: ViewerLabels = {
  loading: 'Loading…',
  readFailed: 'This file could not be read.',
  saveAs: 'Save as…',
  zoom: {
    out: 'Zoom out',
    in: 'Zoom in',
    box: 'Zoom',
    auto: 'Fit',
    fitWidth: 'Fit width',
    fitPage: 'Fit page',
    actual: 'Actual size',
  },
  image: {
    info: '{{width}} × {{height}} px, {{size}}',
    broken: 'This picture could not be drawn.',
    showSource: 'Source',
    showImage: 'Picture',
  },
  text: {
    wrap: 'Wrap',
    wrapTitle: 'Wrap long lines',
  },
  markdown: {
    formatted: 'Formatted',
    formattedTitle: 'Show the page as it reads',
    source: 'Source',
    sourceTitle: 'Show the text it is written in',
    wide: 'Wide',
    wideTitle: 'Use the whole width',
  },
  pdf: {
    previous: 'Previous page',
    next: 'Next page',
    page: 'Page',
    of: 'of {{total}}',
    loading: 'Loading the PDF…',
    broken: 'This PDF could not be opened.',
    notConfigured: 'PDFs cannot be drawn here: the host gave no PDF worker.',
    pageLabel: 'Page {{n}}',
    password: 'Password',
    passwordNeeded: 'This PDF is protected by a password.',
    passwordOpen: 'Open',
    passwordWrong: 'That password is not right.',
  },
  unsupported: {
    tooLarge: 'This file is too big to open here ({{size}}). Save it to look at it.',
    document: 'Office documents are not shown here yet. Save the file to open it.',
    media: 'Videos and sounds are not played here yet. Save the file to open it.',
    font: 'Fonts are not shown here. Save the file to open it.',
    archive: 'Archives are not opened here. Save the file to open it.',
    binary: 'This is a binary file and is not shown here. Save it to open it.',
    unknown: 'This kind of file is not shown here. Save it to open it.',
  },
  external: {
    framed: 'This file is outside the worktree, so it is shown in an isolated frame.',
    blocked: 'This file is outside the worktree and is not shown. Save it to look at it.',
    pdfBlocked:
      'A PDF outside the worktree is not drawn in the page. Save it to open it with a viewer of your own.',
    frameTitle: 'File outside the worktree',
  },
};

/** Labels the host may give: any subset of the tree. */
export type PartialLabels = {
  [K in keyof ViewerLabels]?: ViewerLabels[K] extends string ? string : Partial<ViewerLabels[K]>;
};

/** The defaults with the host's labels over them. A value that is not a string is ignored. */
export function mergeLabels(given: PartialLabels | undefined): ViewerLabels {
  const out: Record<string, unknown> = {};
  for (const [group, value] of Object.entries(DEFAULT_LABELS)) {
    const over = (given as Record<string, unknown> | undefined)?.[group];
    if (typeof value === 'string') {
      out[group] = typeof over === 'string' ? over : value;
    } else {
      const merged: Record<string, string> = {};
      for (const [key, text] of Object.entries(value as Record<string, string>)) {
        const candidate =
          typeof over === 'object' && over !== null
            ? (over as Record<string, unknown>)[key]
            : undefined;
        merged[key] = typeof candidate === 'string' ? candidate : text;
      }
      out[group] = merged;
    }
  }
  return out as unknown as ViewerLabels;
}

/** `{{name}}` slots of a label filled with values. A slot with no value stays as it is. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (slot, name: string) => {
    const value = values[name];
    return value === undefined ? slot : String(value);
  });
}
