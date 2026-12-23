import { LangChainCodeSplitter } from './langchain-splitter';

describe('LangChainCodeSplitter', () => {
    it('keeps distinct line numbers for repeated chunks in plain text', async () => {
        const splitter = new LangChainCodeSplitter(6, 1);
        splitter.setChunkOverlap(0);
        const chunks = await splitter.split('AAAA\nBBBB\nAAAA', 'plain', 'sample.txt');

        expect(chunks.map(chunk => chunk.content)).toEqual(['AAAA', 'BBBB', 'AAAA']);
        expect(chunks.map(({ metadata }) => [metadata.startLine, metadata.endLine])).toEqual([
            [1, 1],
            [2, 2],
            [3, 3],
        ]);
    });

    it('preserves overlapping line ranges when a multi-line chunk repeats', async () => {
        const splitter = new LangChainCodeSplitter(10, 5);
        const chunks = await splitter.split('AAAA\nBBBB\nAAAA\nBBBB', 'plain');

        expect(chunks.map(({ metadata }) => [metadata.startLine, metadata.endLine])).toEqual([
            [1, 2],
            [2, 3],
            [3, 4],
        ]);
    });
});
