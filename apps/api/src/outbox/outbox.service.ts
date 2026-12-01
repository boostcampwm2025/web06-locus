import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Outbox, OutboxStatus, Prisma } from '@prisma/client';
import { OutboxEvent } from '@/common/constants/event-types.constants';

/**
 * 발행 재시도 상한. 5초 주기로 24시간에 해당한다.
 * - 발행 대상이 밀려 주기마다 시도하지 못하면 실제 시간은 더 길어진다.
 */
export const OUTBOX_MAX_RETRY_COUNT = (24 * 60 * 60) / 5;

/** 발행이 이 횟수만큼 실패하면 에러 로그로 알린다. 재시도는 계속한다. */
export const OUTBOX_ALERT_RETRY_COUNT = 5;

@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  async publish(tx: Prisma.TransactionClient, data: OutboxEvent) {
    return tx.outbox.create({
      data: {
        aggregateType: data.aggregateType,
        aggregateId: BigInt(data.aggregateId),
        eventType: data.eventType,
        status: OutboxStatus.PENDING,
        // Prisma 타입에 맞게 조정
        payload: data.payload as Prisma.InputJsonValue,
      },
    });
  }

  async getPendingOutboxEvents(): Promise<Outbox[]> {
    return this.prisma.outbox.findMany({
      where: {
        status: { in: [OutboxStatus.PENDING, OutboxStatus.RETRY] },
      },
      take: 100,
      // 계속 실패하는 이벤트가 새 이벤트를 막지 않도록 적게 실패한 것부터 가져온다.
      orderBy: [{ retryCount: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async updateStatus(id: bigint, status: OutboxStatus) {
    await this.prisma.outbox.update({
      where: { id },
      data: { status, processedAt: new Date() },
    });
  }

  /**
   * 발행 실패를 기록한다.
   * - retryCount를 1 증가시키고, 상한에 도달하면 DEAD, 아니면 RETRY로 전환
   * - 단일 인스턴스 전제: 현재 retryCount로 다음 상태를 계산해 한 번의 UPDATE로 반영
   */
  async markPublishFailed(
    outbox: Pick<Outbox, 'id' | 'retryCount'>,
  ): Promise<{ status: OutboxStatus; retryCount: number }> {
    const retryCount = outbox.retryCount + 1;
    const status =
      retryCount >= OUTBOX_MAX_RETRY_COUNT
        ? OutboxStatus.DEAD
        : OutboxStatus.RETRY;

    await this.prisma.outbox.update({
      where: { id: outbox.id },
      data: { status, retryCount: { increment: 1 }, processedAt: new Date() },
    });

    return { status, retryCount };
  }
}
