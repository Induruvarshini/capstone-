declare module 'mammoth' {
  export interface RawTextOptions {
    arrayBuffer: ArrayBuffer;
    transformDocument?: (document: any) => any;
    includeDefaultStyleMap?: boolean;
    styleMap?: any[];
  }

  export interface RawTextResult {
    value: string;
    messages: Array<{
      type: string;
      message: string;
    }>;
  }

  export function extractRawText(options: RawTextOptions): Promise<RawTextResult>;
}