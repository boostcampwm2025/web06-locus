import { Test, TestingModule } from '@nestjs/testing';
import {
  OUTBOX_MAX_RETRY_COUNT,
  OutboxService,
} from '../../src/outbox/outbox.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { Outbox, OutboxStatus, Prisma } from '@prisma/client';
import {
  AGGREGATE_TYPE,
  OUTBOX_EVENT_TYPE,
} from '@/common/constants/event-types.constants';

describe('OutboxService', () => {
  let service: OutboxService;

  const mockPrismaService = {
    outbox: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<OutboxService>(OutboxService);
  });

  describe('publish', () => {
    test('트랜잭션 내에서 아웃박스 이벤트를 생성해야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        aggregateType: AGGREGATE_TYPE.RECORD,
        aggregateId: '123',
        eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
        payload: { title: 'Test Record', content: 'Test Content' },
      };

      const expectedOutbox: Outbox = {
        id: 1n,
        aggregateType: AGGREGATE_TYPE.RECORD,
        aggregateId: 123n,
        eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
        payload: { title: 'Test Record', content: 'Test Content' },
        status: OutboxStatus.PENDING,
        retryCount: 0,
        createdAt: new Date('2026-01-01'),
        processedAt: null,
      };
      (mockTx.outbox.create as jest.Mock).mockResolvedValue(expectedOutbox);

      // when
      const result = await service.publish(mockTx, eventData);

      // then
      expect(mockTx.outbox.create).toHaveBeenCalledWith({
        data: {
          aggregateType: AGGREGATE_TYPE.RECORD,
          aggregateId: 123n,
          eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
          status: OutboxStatus.PENDING,
          payload: { title: 'Test Record', content: 'Test Content' },
        },
      });
      expect(result).toEqual(expectedOutbox);
    });

    test('aggregateId를 BigInt로 변환하여 저장해야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        eventId: '999',
        eventType: OUTBOX_EVENT_TYPE.RECORD_UPDATED,
        aggregateId: '456',
        aggregateType: AGGREGATE_TYPE.RECORD,
        payload: {},
        timestamp: '2026-01-01T00:00:00.000Z',
      };

      (mockTx.outbox.create as jest.Mock).mockResolvedValue({} as Outbox);

      // when
      await service.publish(mockTx, eventData);

      // then
      expect(mockTx.outbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            aggregateId: 456n,
          }),
        }),
      );
    });

    test('초기 상태를 PENDING으로 설정해야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        eventId: '1',
        eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
        aggregateId: '123',
        aggregateType: AGGREGATE_TYPE.RECORD,
        payload: {},
        timestamp: '2026-01-01T00:00:00.000Z',
      };

      (mockTx.outbox.create as jest.Mock).mockResolvedValue({} as Outbox);

      // when
      await service.publish(mockTx, eventData);

      // then
      expect(mockTx.outbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OutboxStatus.PENDING,
          }),
        }),
      );
    });

    test('RECORD_DELETED 이벤트를 발행할 수 있어야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        eventId: '5',
        eventType: OUTBOX_EVENT_TYPE.RECORD_DELETED,
        aggregateId: '789',
        aggregateType: AGGREGATE_TYPE.RECORD,
        payload: { deletedAt: '2026-01-15T00:00:00.000Z' },
        timestamp: '2026-01-15T00:00:00.000Z',
      };

      (mockTx.outbox.create as jest.Mock).mockResolvedValue({} as Outbox);

      // when
      await service.publish(mockTx, eventData);

      // then
      expect(mockTx.outbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: OUTBOX_EVENT_TYPE.RECORD_DELETED,
          }),
        }),
      );
    });

    test('빈 payload로 이벤트를 발행할 수 있어야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        eventId: '10',
        eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
        aggregateId: '100',
        aggregateType: AGGREGATE_TYPE.RECORD,
        payload: {},
        timestamp: '2026-01-01T00:00:00.000Z',
      };

      (mockTx.outbox.create as jest.Mock).mockResolvedValue({} as Outbox);

      // when
      await service.publish(mockTx, eventData);

      // then
      expect(mockTx.outbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payload: {},
          }),
        }),
      );
    });

    test('트랜잭션 생성 실패 시 예외를 전파해야 한다', async () => {
      // given
      const mockTx = {
        outbox: {
          create: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      const eventData = {
        eventId: '1',
        eventType: OUTBOX_EVENT_TYPE.RECORD_CREATED,
        aggregateId: '123',
        aggregateType: AGGREGATE_TYPE.RECORD,
        payload: {},
        timestamp: '2026-01-01T00:00:00.000Z',
      };

      const error = new Error('Transaction failed');
      (mockTx.outbox.create as jest.Mock).mockRejectedValue(error);

      // when & then
      await expect(service.publish(mockTx, eventData)).rejects.toThrow(error);
    });
  });

  describe('getPendingOutboxEvents', () => {
    test('PENDING 상태의 아웃박스 이벤트를 조회해야 한다', async () => {
      // given
      const mockOutboxEvents: Outbox[] = [
        {
          id: 1n,
          aggregateType: 'RECORD',
          aggregateId: 123n,
          eventType: 'RECORD_CREATED',
          payload: { title: 'Test' },
          status: OutboxStatus.PENDING,
          retryCount: 0,
          createdAt: new Date('2026-01-01'),
          processedAt: null,
        },
      ];
      mockPrismaService.outbox.findMany.mockResolvedValue(mockOutboxEvents);

      // when
      const result = await service.getPendingOutboxEvents();

      // then
      expect(mockPrismaService.outbox.findMany).toHaveBeenCalledWith({
        where: {
          status: { in: [OutboxStatus.PENDING, OutboxStatus.RETRY] },
        },
        take: 100,
        orderBy: [{ retryCount: 'asc' }, { createdAt: 'asc' }],
      });
      expect(result).toEqual(mockOutboxEvents);
    });

    test('RETRY 상태의 아웃박스 이벤트를 조회해야 한다', async () => {
      // given
      const mockOutboxEvents: Outbox[] = [
        {
          id: 2n,
          aggregateType: 'RECORD',
          aggregateId: 456n,
          eventType: 'RECORD_UPDATED',
          payload: { title: 'Updated' },
          status: OutboxStatus.RETRY,
          retryCount: 2,
          createdAt: new Date('2026-01-02'),
          processedAt: null,
        },
      ];
      mockPrismaService.outbox.findMany.mockResolvedValue(mockOutboxEvents);

      // when
      const result = await service.getPendingOutboxEvents();

      // then
      expect(result).toEqual(mockOutboxEvents);
      expect(result[0].status).toBe(OutboxStatus.RETRY);
    });

    test('실패 횟수로 제외하지 않아야 한다', async () => {
      // given
      mockPrismaService.outbox.findMany.mockResolvedValue([]);

      // when
      await service.getPendingOutboxEvents();

      // then: 오래 실패한 이벤트도 계속 발행 대상이다
      const [{ where }] = mockPrismaService.outbox.findMany.mock.calls[0];
      expect(where).toEqual({
        status: { in: [OutboxStatus.PENDING, OutboxStatus.RETRY] },
      });
    });

    test('최대 100개의 이벤트만 조회해야 한다', async () => {
      // given
      mockPrismaService.outbox.findMany.mockResolvedValue([]);

      // when
      await service.getPendingOutboxEvents();

      // then
      expect(mockPrismaService.outbox.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 100,
        }),
      );
    });

    test('적게 실패한 것부터, 횟수가 같으면 오래된 것부터 조회해야 한다', async () => {
      // given
      mockPrismaService.outbox.findMany.mockResolvedValue([]);

      // when
      await service.getPendingOutboxEvents();

      // then: 계속 실패하는 이벤트가 새 이벤트를 막지 않는다
      expect(mockPrismaService.outbox.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ retryCount: 'asc' }, { createdAt: 'asc' }],
        }),
      );
    });

    test('조회 결과가 없으면 빈 배열을 반환해야 한다', async () => {
      // given
      mockPrismaService.outbox.findMany.mockResolvedValue([]);

      // when
      const result = await service.getPendingOutboxEvents();

      // then
      expect(result).toEqual([]);
      expect(result.length).toBe(0);
    });

    test('PENDING과 RETRY 상태 모두 조회해야 한다', async () => {
      // given
      const mockOutboxEvents: Outbox[] = [
        {
          id: 1n,
          aggregateType: 'RECORD',
          aggregateId: 111n,
          eventType: 'RECORD_CREATED',
          payload: {},
          status: OutboxStatus.PENDING,
          retryCount: 0,
          createdAt: new Date('2026-01-01'),
          processedAt: null,
        },
        {
          id: 2n,
          aggregateType: 'RECORD',
          aggregateId: 222n,
          eventType: 'RECORD_UPDATED',
          payload: {},
          status: OutboxStatus.RETRY,
          retryCount: 1,
          createdAt: new Date('2026-01-02'),
          processedAt: null,
        },
      ];
      mockPrismaService.outbox.findMany.mockResolvedValue(mockOutboxEvents);

      // when
      const result = await service.getPendingOutboxEvents();

      // then
      expect(mockPrismaService.outbox.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: [OutboxStatus.PENDING, OutboxStatus.RETRY] },
          }),
        }),
      );
      expect(result).toHaveLength(2);
    });
  });

  describe('updateStatus', () => {
    test('아웃박스 이벤트의 상태를 업데이트해야 한다', async () => {
      // given
      const id = 123n;
      const status = OutboxStatus.PENDING;
      const now = new Date();
      mockPrismaService.outbox.update.mockResolvedValue({
        id,
        status,
        processedAt: now,
      } as Outbox);

      // when
      await service.updateStatus(id, status);

      // then
      expect(mockPrismaService.outbox.update).toHaveBeenCalledWith({
        where: { id },
        data: { status, processedAt: expect.any(Date) },
      });
    });

    test('상태를 RETRY로 업데이트할 수 있어야 한다', async () => {
      // given
      const id = 789n;
      const status = OutboxStatus.RETRY;
      mockPrismaService.outbox.update.mockResolvedValue({} as Outbox);

      // when
      await service.updateStatus(id, status);

      // then
      expect(mockPrismaService.outbox.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: OutboxStatus.RETRY }),
        }),
      );
    });

    test('상태를 DONE로 업데이트할 수 있어야 한다', async () => {
      // given
      const id = 999n;
      const status = OutboxStatus.DONE;
      mockPrismaService.outbox.update.mockResolvedValue({} as Outbox);

      // when
      await service.updateStatus(id, status);

      // then
      expect(mockPrismaService.outbox.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: OutboxStatus.DONE }),
        }),
      );
    });

    test('processedAt을 현재 시간으로 설정해야 한다', async () => {
      // given
      const id = 111n;
      const status = OutboxStatus.DONE;
      const beforeUpdate = new Date();
      mockPrismaService.outbox.update.mockResolvedValue({} as Outbox);

      // when
      await service.updateStatus(id, status);

      // then
      const updateCall = mockPrismaService.outbox.update.mock.calls[0][0];
      const processedAt = updateCall.data.processedAt as Date;
      expect(processedAt).toBeInstanceOf(Date);
      expect(processedAt.getTime()).toBeGreaterThanOrEqual(
        beforeUpdate.getTime(),
      );
    });
  });

  describe('markPublishFailed', () => {
    beforeEach(() => {
      mockPrismaService.outbox.update.mockResolvedValue({} as Outbox);
    });

    test('retryCount를 1 증가시키고 RETRY 상태로 기록해야 한다', async () => {
      // when
      const result = await service.markPublishFailed({
        id: 1n,
        retryCount: 0,
      });

      // then
      expect(mockPrismaService.outbox.update).toHaveBeenCalledWith({
        where: { id: 1n },
        data: {
          status: OutboxStatus.RETRY,
          retryCount: { increment: 1 },
          processedAt: expect.any(Date),
        },
      });
      expect(result).toEqual({ status: OutboxStatus.RETRY, retryCount: 1 });
    });

    test('재시도 상한은 5초 주기 기준 24시간이어야 한다', () => {
      expect(OUTBOX_MAX_RETRY_COUNT).toBe(17_280);
    });

    test.each([
      [5, OutboxStatus.RETRY],
      [17_279, OutboxStatus.RETRY],
      [17_280, OutboxStatus.DEAD],
      [17_281, OutboxStatus.DEAD],
    ])('%i번째 실패는 %s 상태로 기록해야 한다', async (nth, expected) => {
      // when
      const result = await service.markPublishFailed({
        id: 2n,
        retryCount: nth - 1,
      });

      // then
      expect(mockPrismaService.outbox.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: expected,
            retryCount: { increment: 1 },
          }),
        }),
      );
      expect(result).toEqual({ status: expected, retryCount: nth });
    });
  });
});
