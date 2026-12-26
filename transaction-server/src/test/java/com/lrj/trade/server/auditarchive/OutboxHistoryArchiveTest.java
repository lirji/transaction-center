package com.lrj.trade.server.auditarchive;

import com.lrj.trade.core.*;
import java.io.ByteArrayInputStream;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.GZIPInputStream;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import tools.jackson.databind.json.JsonMapper;

class OutboxHistoryArchiveTest {
    @Test void lostResponseAndBadReadCannotAdvanceArchive() throws Exception {
        var now=Instant.parse("2026-01-01T00:00:00Z");
        var event=MemberRegisteredEvent.create(100,101,now);
        var mapper=mock(OutboxArchiveMapper.class);
        var storage=mock(ArchiveObjects.class);
        var archive=new OutboxHistoryArchive(100,Duration.ofDays(1),mapper,storage);
        var row=new OutboxArchiveMapper.Entry(1,100,event.eventId(),event.eventType(),event.aggregateId(),
            MemberEventCodec.encode(event),1,now,now,now,"test.member",2,17,0,null,null,null,0,0,null,true);
        when(mapper.upper(100)).thenReturn(1L);
        when(mapper.page(100,0,1,86400)).thenReturn(List.of(row));
        var saved=new AtomicReference<byte[]>();
        when(storage.putOnce(anyString(),any(),anyString())).thenAnswer(call->{
            byte[] bytes=call.getArgument(1);
            if(saved.compareAndSet(null,bytes)) throw new TradeException("EVIDENCE_UNAVAILABLE","模拟写入后响应丢失");
            assertArrayEquals(saved.get(),bytes);
            return "v1";
        });
        assertThrows(TradeException.class,()->archive.copy(0,0));
        when(storage.recover(anyString(),eq("v1"),eq(saved.get().length))).thenReturn(new byte[]{0},saved.get());
        assertThrows(TradeException.class,()->archive.copy(0,0));
        var page=archive.copy(0,0);
        assertEquals(1,page.after());
        assertTrue(page.completed());
        assertEquals("v1",page.receipts().getFirst().version());
        try(var input=new GZIPInputStream(new ByteArrayInputStream(saved.get()))) {
            var data=JsonMapper.builder().build().readTree(input).get("event");
            assertEquals(row.payload(),data.get("payload").asString());
            assertEquals(17,data.get("offset").asLong());
            assertEquals(2,data.get("partition").asInt());
            assertEquals("test.member",data.get("topic").asString());
        }
        assertThrows(IllegalArgumentException.class,()->archive.copy(10,1));
        var foreign=new OutboxHistoryArchive(101,Duration.ofDays(1),mapper,storage);
        when(mapper.page(101,0,1,86400)).thenReturn(List.of(row));
        assertThrows(TradeException.class,()->foreign.copy(0,1));
        verify(storage,times(3)).putOnce(anyString(),any(),anyString());
    }
}
