// tags.service.spec.ts
import { TagsService } from '@/tags/tags.services';
import { PrismaService } from '@/prisma/prisma.service';
import { RecordSnapshotPublisher } from '@/records/services/records-snapshot-publisher.service';
import { OUTBOX_EVENT_TYPE } from '@/common/constants/event-types.constants';
import {
  InvalidTagNameException,
  SystemTagNotDeletableException,
  TagAlreadyExistsException,
  TagForbiddenException,
  TagNotFoundException,
} from '@/tags/exception/tags.exception';

interface PrismaMock {
  tag: {
    create: jest.Mock;
    findFirst: jest.Mock;
    delete: jest.Mock;
    findMany: jest.Mock;
  };
  $transaction: jest.Mock;
}

// deleteOne의 트랜잭션 안에서 쓰는 클라이언트
const txMock = {
  $queryRaw: jest.fn(),
  recordTag: { findMany: jest.fn() },
  tag: { delete: jest.fn() },
};

const publisherMock = {
  lockRecords: jest.fn(),
  publish: jest.fn(),
};

describe('TagsService - createOne', () => {
  let service: TagsService;
  let prismaMock: PrismaMock;

  beforeEach(() => {
    prismaMock = {
      tag: {
        create: jest.fn(),
        findFirst: jest.fn(),
        delete: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn(
        (callback: (tx: typeof txMock) => Promise<unknown>) => callback(txMock),
      ),
    };

    service = new TagsService(
      prismaMock as unknown as PrismaService,
      publisherMock as unknown as RecordSnapshotPublisher,
    );
    jest.clearAllMocks();
    txMock.$queryRaw.mockResolvedValue([]);
    txMock.recordTag.findMany.mockResolvedValue([]);
    publisherMock.lockRecords.mockImplementation(
      (_tx: unknown, ids: bigint[]) => Promise.resolve(ids),
    );
  });

  test('태그 이름이 빈 문자열이면 InvalidTagNameException을 던지고 DB 조회/생성은 수행하지 않는다', async () => {
    await expect(service.createOne(1n, { name: '' })).rejects.toBeInstanceOf(
      InvalidTagNameException,
    );

    expect(prismaMock.tag.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.tag.create).not.toHaveBeenCalled();
  });

  test('태그 이름이 5자를 초과하면 InvalidTagNameException을 던지고 DB 조회/생성은 수행하지 않는다', async () => {
    await expect(
      service.createOne(1n, { name: '123456' }),
    ).rejects.toBeInstanceOf(InvalidTagNameException);

    expect(prismaMock.tag.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.tag.create).not.toHaveBeenCalled();
  });

  test('이미 동일한 이름의 태그가 존재하면 TagAlreadyExistsException을 던지고 생성은 수행하지 않는다', async () => {
    const userId = 1n;
    const name = '여행';

    prismaMock.tag.findFirst.mockResolvedValueOnce({
      id: 99n,
      name,
      userId,
      isSystem: false,
    });

    await expect(service.createOne(userId, { name })).rejects.toBeInstanceOf(
      TagAlreadyExistsException,
    );

    expect(prismaMock.tag.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaMock.tag.findFirst).toHaveBeenCalledWith({
      where: { userId, name },
    });
    expect(prismaMock.tag.create).not.toHaveBeenCalled();
  });

  test('유효한 태그 이름이고 중복이 없으면 태그를 생성하고 id/name/isSystem을 반환한다', async () => {
    const userId = 1n;
    const name = '여행';

    prismaMock.tag.findFirst.mockResolvedValueOnce(null);
    prismaMock.tag.create.mockResolvedValueOnce({
      id: 10n,
      name,
      isSystem: false,
    });

    const result = await service.createOne(userId, { name });

    expect(prismaMock.tag.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaMock.tag.findFirst).toHaveBeenCalledWith({
      where: { userId, name },
    });

    expect(prismaMock.tag.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.tag.create).toHaveBeenCalledWith({
      data: { name, isSystem: false, userId },
      select: { publicId: true, name: true, isSystem: true },
    });

    expect(result).toEqual({ id: 10n, name, isSystem: false });
  });

  describe('TagsService - deleteOne', () => {
    test('publicId에 해당하는 태그가 없으면 TagNotFoundException을 던지고 delete를 호출하지 않는다', async () => {
      prismaMock.tag.findFirst.mockResolvedValueOnce(null);

      await expect(service.deleteOne(1n, 'tag_pub')).rejects.toBeInstanceOf(
        TagNotFoundException,
      );

      expect(txMock.tag.delete).not.toHaveBeenCalled();
    });

    test('태그는 존재하지만 userId가 다르면 TagForbiddenException을 던지고 delete를 호출하지 않는다', async () => {
      prismaMock.tag.findFirst.mockResolvedValueOnce({
        id: 10n,
        publicId: 'tag_pub',
        userId: 2n,
        isSystem: false,
        name: '여행',
      });

      await expect(service.deleteOne(1n, 'tag_pub')).rejects.toBeInstanceOf(
        TagForbiddenException,
      );

      expect(txMock.tag.delete).not.toHaveBeenCalled();
    });

    test('태그가 시스템 태그이면 SystemTagNotDeletableException을 던지고 delete를 호출하지 않는다', async () => {
      prismaMock.tag.findFirst.mockResolvedValueOnce({
        id: 10n,
        publicId: 'tag_pub',
        userId: 1n,
        isSystem: true,
        name: '시스템',
      });

      await expect(service.deleteOne(1n, 'tag_pub')).rejects.toBeInstanceOf(
        SystemTagNotDeletableException,
      );

      expect(txMock.tag.delete).not.toHaveBeenCalled();
    });

    test('태그가 존재하고 소유자이며 시스템 태그가 아니면 delete를 호출하고 publicId를 반환한다', async () => {
      prismaMock.tag.findFirst.mockResolvedValueOnce({
        id: 10n,
        publicId: 'tag_pub',
        userId: 1n,
        isSystem: false,
        name: '여행',
      });

      txMock.tag.delete.mockResolvedValueOnce({ publicId: 'tag_pub' });

      const result = await service.deleteOne(1n, 'tag_pub');

      expect(txMock.tag.delete).toHaveBeenCalledWith({
        where: { id: 10n },
        select: { publicId: true },
      });

      expect(result).toEqual({ publicId: 'tag_pub' });
    });

    describe('검색 동기화', () => {
      const ownTag = {
        id: 10n,
        publicId: 'tag_pub',
        userId: 1n,
        isSystem: false,
        name: '여행',
      };

      test('태그가 붙은 기록마다 같은 트랜잭션에서 스냅샷 이벤트를 발행해야 한다', async () => {
        prismaMock.tag.findFirst.mockResolvedValueOnce(ownTag);
        txMock.recordTag.findMany.mockResolvedValueOnce([
          { recordId: 3n },
          { recordId: 1n },
        ]);
        publisherMock.lockRecords.mockResolvedValueOnce([1n, 3n]);
        txMock.tag.delete.mockResolvedValueOnce({ publicId: 'tag_pub' });

        await service.deleteOne(1n, 'tag_pub');

        expect(txMock.recordTag.findMany).toHaveBeenCalledWith({
          where: { tagId: 10n },
          select: { recordId: true },
        });
        expect(publisherMock.lockRecords).toHaveBeenCalledWith(txMock, [
          3n,
          1n,
        ]);
        expect(publisherMock.publish.mock.calls).toEqual([
          [txMock, OUTBOX_EVENT_TYPE.RECORD_UPDATED, 1n],
          [txMock, OUTBOX_EVENT_TYPE.RECORD_UPDATED, 3n],
        ]);
      });

      test('태그 행 잠금 → 기록 조회 → 기록 잠금 → 태그 삭제 → 발행 순서여야 한다', async () => {
        prismaMock.tag.findFirst.mockResolvedValueOnce(ownTag);
        txMock.recordTag.findMany.mockResolvedValueOnce([{ recordId: 1n }]);
        txMock.tag.delete.mockResolvedValueOnce({ publicId: 'tag_pub' });

        await service.deleteOne(1n, 'tag_pub');

        const order = [
          txMock.$queryRaw.mock.invocationCallOrder[0],
          txMock.recordTag.findMany.mock.invocationCallOrder[0],
          publisherMock.lockRecords.mock.invocationCallOrder[0],
          txMock.tag.delete.mock.invocationCallOrder[0],
          publisherMock.publish.mock.invocationCallOrder[0],
        ];
        expect(order).toEqual([...order].sort((a, b) => a - b));
      });

      test('그 사이 삭제된 기록은 발행하지 않아야 한다', async () => {
        prismaMock.tag.findFirst.mockResolvedValueOnce(ownTag);
        txMock.recordTag.findMany.mockResolvedValueOnce([
          { recordId: 1n },
          { recordId: 2n },
        ]);
        publisherMock.lockRecords.mockResolvedValueOnce([2n]);
        txMock.tag.delete.mockResolvedValueOnce({ publicId: 'tag_pub' });

        await service.deleteOne(1n, 'tag_pub');

        expect(publisherMock.publish.mock.calls).toEqual([
          [txMock, OUTBOX_EVENT_TYPE.RECORD_UPDATED, 2n],
        ]);
      });

      test('붙은 기록이 없으면 이벤트를 발행하지 않아야 한다', async () => {
        prismaMock.tag.findFirst.mockResolvedValueOnce(ownTag);
        txMock.tag.delete.mockResolvedValueOnce({ publicId: 'tag_pub' });

        await service.deleteOne(1n, 'tag_pub');

        expect(publisherMock.publish).not.toHaveBeenCalled();
      });
    });
  });

  describe('TagsService - findAll', () => {
    test('userId로 태그 목록을 조회하면 publicId/isSystem/name만 선택해서 반환한다', async () => {
      const userId = 1n;

      const rows = [
        { publicId: 'tag_a', isSystem: false, name: '여행' },
        { publicId: 'tag_b', isSystem: true, name: '시스템' },
      ];

      prismaMock.tag.findMany.mockResolvedValueOnce(rows);

      const result = await service.findAll(userId);

      expect(prismaMock.tag.findMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.tag.findMany).toHaveBeenCalledWith({
        where: { userId },
        select: {
          publicId: true,
          isSystem: true,
          name: true,
        },
      });

      expect(result).toEqual(rows);
    });

    test('태그가 없으면 빈 배열을 반환한다', async () => {
      const userId = 1n;

      prismaMock.tag.findMany.mockResolvedValueOnce([]);

      const result = await service.findAll(userId);

      expect(prismaMock.tag.findMany).toHaveBeenCalledWith({
        where: { userId },
        select: {
          publicId: true,
          isSystem: true,
          name: true,
        },
      });
      expect(result).toEqual([]);
    });
  });
});
