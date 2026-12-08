import { Injectable } from '@nestjs/common';
import { CreateTagRequestDto } from './dto/create-tag.request.dto';
import { PrismaService } from '@/prisma/prisma.service';
import {
  InvalidTagNameException,
  SystemTagNotDeletableException,
  TagAlreadyExistsException,
  TagForbiddenException,
  TagNotFoundException,
} from './exception/tags.exception';
import { TagDto } from './dto/tags.response.dto';
import { TagRowType } from './types/tag.type';
import { RecordSnapshotPublisher } from '@/records/services/records-snapshot-publisher.service';
import { OUTBOX_EVENT_TYPE } from '@/common/constants/event-types.constants';

@Injectable()
export class TagsService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly recordSnapshotPublisher: RecordSnapshotPublisher,
  ) {}

  async createOne(
    userId: bigint,
    requestDto: CreateTagRequestDto,
  ): Promise<{ publicId: string; name: string; isSystem: boolean }> {
    await this.validateTagName(userId, requestDto.name);

    const created = await this.prismaService.tag.create({
      data: {
        name: requestDto.name,
        isSystem: false,
        userId: userId,
      },
      select: {
        publicId: true,
        name: true,
        isSystem: true,
      },
    });

    return created;
  }

  async findByName(userId: bigint, name: string) {
    return await this.prismaService.tag.findFirst({
      where: {
        userId: userId,
        name: name,
      },
    });
  }

  async findByPublicId(userId: bigint, publicId: string) {
    return await this.prismaService.tag.findFirst({
      where: {
        userId: userId,
        publicId: publicId,
      },
    });
  }

  async findManyByRecordIds(
    userId: bigint,
    recordIds: bigint[],
  ): Promise<TagRowType[]> {
    if (recordIds.length === 0) return [];

    const rows = await this.prismaService.recordTag.findMany({
      where: {
        recordId: { in: recordIds },
        tag: { userId },
      },
      select: {
        recordId: true,
        tag: {
          select: {
            publicId: true,
            name: true,
          },
        },
      },
    });

    // 평탄화 (recordId, tagPublicId, tagName)
    return rows.map((rt) => ({
      recordId: rt.recordId,
      tagPublicId: rt.tag.publicId,
      tagName: rt.tag.name,
    }));
  }

  async deleteOne(userId: bigint, publicId: string) {
    const tag = await this.findByPublicId(userId, publicId);

    if (tag === null) {
      throw new TagNotFoundException(publicId);
    }

    if (tag.userId !== userId) {
      throw new TagForbiddenException(publicId);
    }

    if (tag.isSystem) {
      throw new SystemTagNotDeletableException(publicId);
    }

    // 태그가 지워지면 붙어 있던 기록의 검색 문서(tags)도 바뀌므로 함께 발행한다.
    return await this.prismaService.$transaction(async (tx) => {
      // 태그 행을 먼저 잠가, 이 태그를 붙이는 중인 요청이 끝난 뒤에 붙은 기록을 읽는다.
      await tx.$queryRaw`SELECT id FROM locus.tags WHERE id = ${tag.id} FOR UPDATE`;

      const recordTags = await tx.recordTag.findMany({
        where: { tagId: tag.id },
        select: { recordId: true },
      });
      const recordIds = await this.recordSnapshotPublisher.lockRecords(
        tx,
        recordTags.map(({ recordId }) => recordId),
      );

      const deleted = await tx.tag.delete({
        where: {
          id: tag.id,
        },
        select: {
          publicId: true,
        },
      });

      for (const recordId of recordIds) {
        await this.recordSnapshotPublisher.publish(
          tx,
          OUTBOX_EVENT_TYPE.RECORD_UPDATED,
          recordId,
        );
      }

      return deleted;
    });
  }

  async findAll(userId: bigint): Promise<TagDto[]> {
    return await this.prismaService.tag.findMany({
      where: {
        userId: userId,
      },
      select: {
        publicId: true,
        isSystem: true,
        name: true,
      },
    });
  }

  private async validateTagName(userId: bigint, name: string) {
    if (name.length === 0) {
      throw new InvalidTagNameException(name);
    }

    if (name.length > 5) {
      throw new InvalidTagNameException(name);
    }

    if ((await this.findByName(userId, name)) !== null) {
      throw new TagAlreadyExistsException(name);
    }
  }
}
