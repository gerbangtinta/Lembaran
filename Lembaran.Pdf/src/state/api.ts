import type { SearchHit } from '@lembaran/framework';
import type { ExtractedText } from '../feature/search';

/** What the adapter can do on behalf of a host (the hub, a script, a link). */
export interface PdfReaderApi {
  goToPage(page: number): void;
  search(query: string): Promise<SearchHit[]>;
  exportText(): Promise<string>;
  /** Page-mapped, capped, and the only shape a host should cite from. */
  exportPages(options?: { maxPages?: number; maxChars?: number }): Promise<ExtractedText>;
}
