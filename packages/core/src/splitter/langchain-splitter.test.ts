import { LangChainCodeSplitter } from './langchain-splitter';

describe('LangChainCodeSplitter', () => {
    it.each(['python', 'text'])('respects zero overlap when splitting %s', async (language) => {
        const splitter = new LangChainCodeSplitter(10, 0);
        const lines = ['a = 1', 'b = 2', 'c = 3'];

        const chunks = await splitter.split(lines.join('\n'), language);

        expect(chunks.map(chunk => chunk.content)).toEqual(lines);
    });
});
