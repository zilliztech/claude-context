import { MilvusVectorDatabase } from './milvus-vectordb';
import { LoadState, MetricType } from '@zilliz/milvus2-sdk-node';

const execute = (status: Record<string, unknown>) => {
    const search = jest.fn().mockResolvedValue({ status, results: [] });
    const db = Object.assign(Object.create(MilvusVectorDatabase.prototype), {
        ensureInitialized: async () => {}, client: { search, getLoadState: async () => ({ state: LoadState.LoadStateLoaded }) }
    });
    const results = db.hybridSearch('example', [
        { data: [1, 0], anns_field: 'vector', param: {}, limit: 3 },
        { data: 'raw query', anns_field: 'sparse_vector', param: {}, limit: 3 }
    ]);
    return { search, results };
};

it('matches index metrics and leaves a valid empty response alone', async () => {
    const { search, results } = execute({ error_code: 'Success', code: 0 });
    await expect(results).resolves.toEqual([]);
    const [dense, sparse] = search.mock.calls[0][0].data;
    expect(dense.metric_type).toBe(MetricType.COSINE);
    expect(sparse).toMatchObject({ metric_type: MetricType.BM25, data: 'raw query' });
});

it.each([{code: 6}, {error_code: 'IllegalArgument'}, {error_code: 6}])('surfaces backend errors instead of false misses: %p', async status => {
    await expect(execute({...status, reason: 'rejected metric'}).results).rejects.toThrow('rejected metric');
});
