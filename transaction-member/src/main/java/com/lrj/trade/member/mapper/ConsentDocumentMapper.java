package com.lrj.trade.member.mapper;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import com.lrj.trade.member.model.*;

/** ConsentDocumentService的持久化边界；SQL仅位于同名XML，事务由业务层统一编排。 */
@Mapper
public interface ConsentDocumentMapper {
    /** 追加不可变条款版本，重复版本由唯一约束拒绝。 */
    int insertDocument(@Param("tenant") long tenant, @Param("purpose") String purpose, @Param("documentVersion") String documentVersion, @Param("title") String title, @Param("contentUrl") String contentUrl, @Param("contentHash") String contentHash);

    /** 按租户用途版本精确读取条款编号。 */
    String findDocumentId(@Param("tenant") long tenant, @Param("purpose") String purpose, @Param("documentVersion") String documentVersion);

    /** 有界查询已发布条款，不跨租户合并版本。 */
    List<Document> listDocuments(@Param("tenant") long tenant, @Param("after") long after, @Param("limit") int limit);
    /** 与旧列表共享查询范围，计算指定条件下的全量条数。 */
    long listDocumentsCount(@Param("tenant") long tenant);
    /** 按稳定顺序取指定偏移的页内记录，首页从零开始。 */
    List<Document> listDocumentsAtOffset(@Param("tenant") long tenant, @Param("limit") int limit, @Param("offset") long offset);
}
