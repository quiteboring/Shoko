export type Series = {
  site: string;
  siteName: string;
  title: string;
  url: string;
  latest?: string;
  cover?: string;
  meta?: string;
  type?: string;
  altTitles?: string[];
  authors?: string[];
  mergeKey?: string;
  description?: string;
};

export type Chapter = {
  site: string;
  title: string;
  url: string;
  meta?: string;
  external?: boolean;
  locked?: boolean;
};

export type Source = {
  id: string;
  name: string;
  search(query: string): Promise<Series[]>;
  chapters(ref: string): Promise<Chapter[]>;
  pages(ref: string): Promise<string[]>;
  owns(ref: string): boolean;
};
