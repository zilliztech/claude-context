import { Context } from './context';
import { OpenAIEmbedding } from './embedding/openai-embedding';

const create = jest.fn();
jest.mock('openai', () => ({ __esModule: true, default: jest.fn(() => ({ embeddings: { create } })) }));
const prefix = 'Instruct: Given a code search query about a repository, retrieve the source code file that must be read or edited\nQuery:';
const baseURL = 'http://127.0.0.1:8000/v1';

beforeEach(() => {
    create.mockReset().mockResolvedValue({ data: [{ embedding: [1, 0] }] });
});

it.each(['0.6b', '4b'])('keeps documents bare and prefixes %s queries once', async size => {
    const model = `papr-ai/papr-embed-code-1-${size}`;
    const client = new OpenAIEmbedding({ model, apiKey: 'unused', baseURL });
    await client.embedBatch(['source']);
    expect(create.mock.calls[create.mock.calls.length - 1][0].input).toEqual(['source']);
    for (const query of ['find', prefix + 'find']) {
        await client.embedQuery(query);
        expect(create.mock.calls[create.mock.calls.length - 1][0].input).toBe(prefix + 'find');
    }
});

it.each(['other', 'papr-ai/papr-embed-code-1-0.6b-Q'])('leaves %s alone', async model => {
    await new OpenAIEmbedding({ model, apiKey: 'unused', baseURL }).embedQuery('exact');
    expect(create.mock.calls[create.mock.calls.length - 1][0].input).toBe('exact');
});

it.each([true, false])('routes only dense queries to embedQuery (hybrid: %s)', async hybrid => {
    const embedding = { embed: jest.fn(), embedQuery: jest.fn().mockResolvedValue({ vector: [1, 0] }) };
    const db = { hasCollection: async () => true, query: async () => [],
        hybridSearch: jest.fn().mockResolvedValue([]), search: jest.fn().mockResolvedValue([]) };
    const ctx = Object.assign(Object.create(Context.prototype), {
        getCollectionName: () => 'test', getIsHybrid: () => hybrid, embedding, vectorDatabase: db
    });
    await ctx.semanticSearch('/example', 'raw query');
    expect(embedding.embedQuery).toHaveBeenCalledWith('raw query');
    expect(embedding.embed).not.toHaveBeenCalled();
    if (hybrid) expect(db.hybridSearch.mock.calls[0][1].map((r: {data: unknown}) => r.data)).toEqual([[1, 0], 'raw query']);
    else expect(db.search.mock.calls[0][1]).toEqual([1, 0]);
});
