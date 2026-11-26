import mammoth from 'mammoth';

export interface ExtractedWord {
  text: string;
  pageCount: number;
  totalChars: number;
}

export async function extractWord(file: File): Promise<ExtractedWord> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    
    const text = result.value;
    const totalChars = text.length;
    
    // Estimate page count (assuming ~2500 characters per page for Word docs)
    const pageCount = Math.max(1, Math.ceil(totalChars / 2500));
    
    return {
      text,
      pageCount,
      totalChars
    };
  } catch (error) {
    console.error('Error extracting Word document:', error);
    throw new Error(`Failed to extract Word document: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

export function extractWordPages(text: string, charsPerPage: number = 2500): Array<{ pageNumber: number; text: string }> {
  const pages: Array<{ pageNumber: number; text: string }> = [];
  const totalChars = text.length;
  
  for (let i = 0; i < totalChars; i += charsPerPage) {
    const pageText = text.slice(i, i + charsPerPage);
    if (pageText.trim().length > 0) {
      pages.push({
        pageNumber: Math.floor(i / charsPerPage) + 1,
        text: pageText
      });
    }
  }
  
  return pages;
}