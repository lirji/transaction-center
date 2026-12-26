package com.lrj.trade.server;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CatalogInvalidationsTest {
    @Test void burstCoalescesButConcurrentCommitRequiresAnotherRotation() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var rotated = new CopyOnWriteArrayList<Long>();
        try (var executor = Executors.newSingleThreadExecutor()) {
            var tasks = new CatalogInvalidations(executor, tenant -> {
                rotated.add(tenant);
                entered.countDown();
                try { assertTrue(release.await(5,TimeUnit.SECONDS)); }
                catch (InterruptedException e) { throw new AssertionError(e); }
            });
            tasks.submit(1);
            try {
                assertTrue(entered.await(2,TimeUnit.SECONDS));
                for (int i=0;i<1000;i++) tasks.submit(1);
                tasks.submit(2);
                assertEquals(999,tasks.coalesced());
            } finally { release.countDown(); }
            executor.submit(()->{}).get(3,TimeUnit.SECONDS);
            assertEquals(List.of(1L,1L,2L),rotated);
        }
    }

    @Test void rejectedTaskDoesNotSuppressLaterCommit() {
        var queue = new ArrayBlockingQueue<Runnable>(1);
        var rotated = new ArrayList<Long>();
        var tasks = new CatalogInvalidations(task -> {
            if (!queue.offer(task)) throw new RejectedExecutionException();
        }, rotated::add);
        tasks.submit(1);
        assertThrows(RejectedExecutionException.class,()->tasks.submit(2));
        queue.remove().run();
        tasks.submit(2);
        queue.remove().run();
        assertEquals(List.of(1L,2L),rotated);
    }
}
