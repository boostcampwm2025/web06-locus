import { Prisma } from '@prisma/client';
import { RecordSnapshotPublisher } from '@/records/services/records-snapshot-publisher.service';
import { RecordSnapshotService } from '@/records/services/records-snapshot.service';
import { OutboxService } from '@/outbox/outbox.service';
import {
  AGGREGATE_TYPE,
  OUTBOX_EVENT_TYPE,
} from '@/common/constants/event-types.constants';

describe('RecordSnapshotPublisher', () => {
  const snapshotService = { buildSnapshot: jest.fn() };
  const outboxService = { publish: jest.fn() };
  const publisher = new RecordSnapshotPublisher(
    snapshotService as unknown as RecordSnapshotService,
    outboxService as unknown as OutboxService,
  );

  beforeEach(() => jest.clearAllMocks());

  describe('lockRecords', () => {
    test('기록이 없으면 쿼리 없이 빈 배열을 반환해야 한다', async () => {
      const tx = { $queryRaw: jest.fn() };

      const result = await publisher.lockRecords(
        tx as unknown as Prisma.TransactionClient,
        [],
      );

      expect(result).toEqual([]);
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    test('중복을 빼고 id 순서로 records 행을 잠근 뒤, 남아 있는 기록 id를 반환해야 한다', async () => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 1n }, { id: 3n }]),
      };

      const result = await publisher.lockRecords(
        tx as unknown as Prisma.TransactionClient,
        [3n, 1n, 3n, 5n],
      );

      expect(result).toEqual([1n, 3n]);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [query] = tx.$queryRaw.mock.calls[0] as [Prisma.Sql];
      expect(query.sql).toMatch(/FROM locus\.records/);
      expect(query.sql).toMatch(/ORDER BY id\s+FOR UPDATE/);
      expect(query.values).toEqual([1n, 3n, 5n]);
    });
  });

  describe('publish', () => {
    test('같은 트랜잭션에서 스냅샷을 만들어 Outbox에 저장해야 한다', async () => {
      const tx = {} as Prisma.TransactionClient;
      snapshotService.buildSnapshot.mockResolvedValue({ recordId: '7' });

      await publisher.publish(tx, OUTBOX_EVENT_TYPE.RECORD_UPDATED, 7n);

      expect(snapshotService.buildSnapshot).toHaveBeenCalledWith(tx, 7n);
      expect(outboxService.publish).toHaveBeenCalledWith(tx, {
        aggregateType: AGGREGATE_TYPE.RECORD,
        aggregateId: '7',
        eventType: OUTBOX_EVENT_TYPE.RECORD_UPDATED,
        payload: { recordId: '7' },
      });
    });
  });
});
